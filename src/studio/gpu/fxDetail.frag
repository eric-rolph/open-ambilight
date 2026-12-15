flat in vec4 power;
flat in vec3 info,emitter;
in float fold;
in vec3 scanTint;
in vec2 uv;
in vec3 world;
uniform sampler2D uDepth;
uniform float uScale,uHaze,uAirTime;
uniform int uMistCount;
uniform vec4 uMist[MIST_MAX*4];
out vec4 outColor;

// Use the actual fog and haze fields at this point along the beam. A
// foreground cloud on the other side of the stage must not light it up.
float localMist(vec3 point) {
    float mass=0.;
    for(int i=0;i<MIST_MAX;i++) {
        if(i>=uMistCount)break;
        vec4 source=uMist[i*4],flow=uMist[i*4+2];
        vec3 center,extent;
        fxBounds(source,flow,uMist[i*4+3],center,extent);
        vec3 a=(point-center)/extent;
        float falloff=1.-dot(a,a);
        if(falloff<=0.)continue;
        float n=airDensity(a,int(source.w),flow.x,flow.w*47.);
        mass+=sq(falloff)*n*(.34+1.39*flow.z)*uMist[i*4+1].w;
    }
    return min(mass,1.6);
}

void main() {
    int k=int(info.x);
    vec2 screen=gl_FragCoord.xy/uResolution;
    float surface=viewDepth(texture(uDepth,screen).r);
    float depth=1./gl_FragCoord.w;
    float mask=smoothstep(-.003,.014,surface-depth);
    if(mask<=0.||power.a<=0.)discard;
    float r=length(uv);
    float alpha=0.;
    float energy=1.;
    vec3 color=power.rgb;
    if(k==4||k==10||k==12) {
        float s=uv.y;
        vec3 path=world-emitter;
        float travel=max(.001,length(path));
        float phase=sat(dot(path/travel,normalize(uEye-world)));
        // Nearby rays share the same billowing air, even in overlapping cues.
        // Drift follows the show clock, independent of scan speed or phase.
        vec3 air=world*vec3(.43,.78,.39)+uAirTime*vec3(.27,.055,-.11);
        float wind=field(air*.54);
        air.y+=.68*wind;
        float body=field(air);
        float swirl=field(air.yzx*2.45+1.7*body);
        float fine=field(air.zxy*5.8+swirl);
        float density=.26+1.28*smoothstep(.19,.81,.44*body+.28*swirl+.12*fine+.16*wind);
        float forward=.65+.43*sq(phase)+.74*sq(sq(sq(phase)));
        float extinction=exp(-travel*(.012+.016*uHaze));
        float airLight=sqrt(uHaze*sq(density)+2.2*localMist(world));
        float scatter=airLight*forward*extinction*(1.-smoothstep(.69,1.,s));
        scatter*=sat((visible(emitter,world)-.06)/.94);
        if(k==4) {
            // Pixel footprint integrates the core across a reconstruction
            // filter. Keep the skirt broad enough to read in a wide shot.
            float px=abs(uv.x)*info.z;
            float sigma=clamp(length(vec2(.52,(.004+.00047*travel)*uFocal/depth)),.52,2.1);
            float core=exp(-.5*sq(px/sigma));
            float halo=.174*exp(-.5*sq(px/(sigma*3.65)))+.034*exp(-.5*sq(px/(sigma*7.1)));
            energy=scatter*(1.58*core+halo)*(.66+.34*smoothstep(.0,.13,s));
            color=mix(color,vec3(max(color.r,max(color.g,color.b))),.045*core*smoothstep(.7,2.2,scatter));
        } else {
            float u=uv.x/max(.0001,s);
            color=scanTint/max(.0001,s);
            float grazing=abs(fold/max(.0001,s));
            float column=.37+.76*inversesqrt(.018+sq(grazing*2.6));
            float a=u*6.2831853;
            float samples=k==12?info.z:info.z-1.;
            // A continuous film, traversed by narrow bands of light. Suppress
            // comb aliasing where the scan converges on its source.
            float tooth=pow(.5+.5*cos(a*samples),9.)*(1.-smoothstep(.07,.52,fwidth(u)*samples));
            float lobe=pow(.5+.5*cos(3.*a-4.*info.y),4.);
            float stripe=.53+.27*tooth+.35*lobe+.16*sq(sin(5.*a+info.y));
            float rim=k==12?1.:smoothstep(0.,.025,min(u,1.-u));
            energy=(k==12?.185:.255)*scatter*column*stripe*rim/(.78+1.54*s);
        }
    } else if(k==13) {
        float px=abs(uv.x)*info.z;
        energy=(1.05*exp(-.7*px*px)+.20*exp(-.045*px*px))*visible(emitter,world);
    } else if(k==11) {
        vec2 q=uv*vec2(1.61,1.);
        float rr=dot(q,q);
        float core=exp(-rr*142.);
        float flare=.35*exp(-abs(q.y)*48.-abs(q.x)*2.9);
        energy=core*3.4+exp(-rr*17.)*.98+exp(-rr*4.4)*.32+flare;
        color=mix(color,vec3(max(color.r,max(color.g,color.b))),.75*core);
    } else if(k==5||k==6) {
        float width=.45+.55*uv.y;
        float tip=exp(-sq((uv.y-.94)*9.));
        float star=(.15+.87*sq(uv.y)+.94*tip);
        energy=(1.-smoothstep(.02,width,abs(uv.x)))*star;
        if(k==6)energy*=1.21;
    } else if(k==7) {
        float edge=max(abs(uv.x),abs(uv.y));
        energy=1.-smoothstep(.46,1.,edge);
        alpha=.83;
    } else if(k==8) {
        energy=exp(-4.*r*r);
        alpha=.45;
    } else {
        if(r>=1.)discard;
        float rim=exp(-sq((r-.835)*7.7));
        float glint=exp(-sq(length(uv-vec2(-.38,.51))*5.));
        float reflection=exp(-sq(length(uv-vec2(.44,-.58))*7.1));
        vec3 film=.57+.43*cos(vec3(.1,2.19,4.28)+uv.y*4.+info.z+.64*info.y);
        color=mix(color,film,.41)+vec3(glint);
        energy=.025+.46*rim+.79*glint+.50*reflection;
        alpha=.42;
    }
    // This pass writes into the square-root encoded scene prior to bloom.
    // Use premultiplied coverage for solid flakes and additive emission for
    // rays. A zero envelope contributes neither opacity nor radiance.
    float opacity=mask*energy*sqrt(power.a);
    outColor=vec4(sqrt(max(color,vec3(0.)))*opacity*uScale,alpha*opacity);
}
