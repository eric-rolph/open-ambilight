in vec2 uv;
out vec4 pixel;
uniform sampler2D uBase,uGeometry,uDepth,uLight;
uniform bool uRock,uBlack;
uniform vec3 uAmbient,uSpillLeft,uSpillRight;
uniform int uSteps;
// Independent environmental fill. Preserve emitted light, beams and spill.
uniform float uRoom,uExposure,uLightScale,uReflection,uTwilight;

vec3 sky(vec3 d){
    vec3 color=mix(vec3(.0017,.002,.006),vec3(.013,.016,.043),sat(.68+d.y*1.7));
    if(uRock){
        vec2 s=vec2(atan(d.x,d.z),d.y)*850.;
        vec2 p=floor(s);
        float h=fract(52.982*fract(dot(p,vec2(.06711,.00583))));
        color+=smoothstep(.993,1.,h)*(1.-smoothstep(.03,.49,length(fract(s)-.5)))*.32*(1.-smoothstep(.05,.45,uTwilight));
        float high=noise2(s*.011);
        color+=vec3(.025,.008,.019)*sq(high);
    }
    vec3 night=uRock ? color*.59 : color*.21;
    if(uTwilight<=.001) return night;
    // Colorado amphitheatre dusk -> sunset -> golden hour horizon progression
    float horiz=sat(1.-abs(d.y)*2.1);
    vec3 duskSky=mix(vec3(.028,.045,.13),vec3(.18,.11,.22),horiz*horiz);
    vec3 sunsetSky=mix(vec3(.06,.11,.26),vec3(.68,.29,.12),pow(horiz,1.6));
    vec3 goldenSky=mix(vec3(.16,.30,.56),vec3(.88,.60,.30),pow(horiz,1.8));
    vec3 day=uTwilight<.45
      ? mix(night,duskSky,uTwilight/.45)
      : uTwilight<.78
        ? mix(duskSky,sunsetSky,(uTwilight-.45)/.33)
        : mix(sunsetSky,goldenSky,(uTwilight-.78)/.22);
    return day;
}

// Trace one glossy reflection along the deck's reflected view ray in the
// current depth image. No history buffer, so cuts and blackouts cannot ghost.
vec3 deckReflection(vec3 pos,vec3 d,vec3 normal) {
    vec3 dir=reflect(d,normal);
    if(dir.y>=-.001)return vec3(0.);
    float reach=max(uSize.z,uSize.y)*1.32;
    float dist=.025;
    vec2 p=uv;
    float prev=0.;
    float visibility=0.;
    for(int i=0;i<18;++i){
        if(i>=uSteps)break;
        prev=dist;
        dist=reach*sq((float(i)+1.)/float(uSteps));
        vec4 clip=uVP*vec4(pos+dir*dist,1.);
        p=clip.xy*(.5/clip.w)+.5;
        if(min(p.x,p.y)<.001||max(p.x,p.y)>.999)break;
        float sceneZ=viewDepth(textureLod(uDepth,p,0.).r);
        if(clip.w>sceneZ+.018){
            // Reject depth discontinuities from objects in front of the ray.
            if(clip.w-sceneZ>max(dist-prev,.08)*1.7)break;
            for(int j=0;j<3;++j){
                float mid=.5*(prev+dist);
                clip=uVP*vec4(pos+dir*mid,1.);
                p=clip.xy*(.5/clip.w)+.5;
                if(clip.w>viewDepth(textureLod(uDepth,p,0.).r)) dist=mid; else prev=mid;
            }
            // Reproject the confirmed hit. The final binary-search sample
            // can still be in empty air, especially around a thin truss.
            clip=uVP*vec4(pos+dir*dist,1.);
            p=clip.xy*(.5/clip.w)+.5;
            float error=abs(clip.w-viewDepth(textureLod(uDepth,p,0.).r));
            float confidence=1.-smoothstep(.03,.07+1.5*(dist-prev),error);
            visibility=confidence*(1.-smoothstep(.42,1.04,dist/reach));
            break;
        }
    }
    if(visibility<=0.)return vec3(0.);
    int m=int(textureLod(uGeometry,p,0.).a*255.+.5);
    if(m<2)return vec3(0.);
    vec2 offset=vec2(1.,2.)*(.5+dist/reach)/uResolution;
    // Reflected scatter is a soft highlight on a brushed surface. Never
    // copy a full-strength silhouette of haze in front of black hardware.
    vec4 scatter=.5*textureLod(uLight,p,0.)+.25*(textureLod(uLight,p+offset,0.)+textureLod(uLight,p-offset,0.));
    vec3 light=scatter.rgb*((m==3||m==5||m==6?.12:.48)/uLightScale);
    vec3 tint=textureLod(uBase,p,0.).rgb;
    if(m>=8) {
        // Smear bright reflected diodes along the brushed deck.
        tint=.50*tint+.25*(textureLod(uBase,p+offset,0.).rgb+textureLod(uBase,p-offset,0.).rgb);
    }
    float wetness=.71+.29*noise2(pos.xz*vec2(28.,3.));
    return (light+tint*tint*(m>=8?.84:.075*uRoom)*(1.-sat(scatter.a)))*visibility*wetness*pow(1.-abs(d.y),3.);
}

// Six short horizons around contact points on the deck and hardware.
// Reconstruct in metres to give contact shading the same size at every zoom.
float contact(vec3 pos,vec3 normal,float depth){
    float radius=clamp(.047*uSize.y,.18,.62);
    vec2 delta=vec2(1.,0.)*min(13.,radius*uFocal/depth);
    float covered=0.;
    for(int i=0;i<6;i++){
        vec2 coord=uv+delta*(.24+.123*float(i))/uResolution;
        vec3 point=uEye+viewVector(coord)*viewDepth(textureLod(uDepth,coord,0.).r);
        vec3 diff=point-pos;
        float len2=dot(diff,diff);
        float cosine=(dot(normal,diff)-.007)*inversesqrt(len2+.0001);
        covered+=sat(cosine)*sat(1.-len2/(radius*radius));
        delta=mat2(-.73737,.67549,-.67549,-.73737)*delta;
    }
    return 1.-min(.58,covered*.33);
}

void main() {
    vec3 ray=viewVector(uv);
    vec3 d=normalize(ray);
    float z=texture(uDepth,uv).r;
    vec4 info=texture(uGeometry,uv);
    int m=int(info.w*255.+.5);
    vec3 n=normalize(info.xyz*2.-1.);
    vec3 pos=uEye+viewDepth(z)*ray;
    vec3 albedo=texture(uBase,uv).rgb;
    vec3 diffuse=albedo*albedo;
    vec3 c;
    vec4 volume=texture(uLight,uv);
    vec3 light=volume.rgb/uLightScale;
    float trim=sat(1.-abs(dot(d,n)));
    float key=sat(dot(n,vec3(.375,-.71,-.59)));
    if(m==0)c=sky(d)*uRoom;
    else if(m==1){
        c=uRoom*diffuse*(.15+trim*.44)*vec3(.67,.79,1.25);
        c+=uAmbient*trim*.035;
        if(!uBlack&&uSteps>0&&uReflection>.001)c+=uReflection*deckReflection(pos,d,n);
    }else if(m==2){
        float h=sat(pos.y/uSize.y);
        float moon=.046+.14*key+.12*sq(trim);
        vec3 sunFill=uTwilight>0. ? diffuse*vec3(1.15,.72,.44)*uTwilight*(.16+.42*key) : vec3(0.);
        c=uRoom*(diffuse*moon*(1.-.62*h)+vec3(.003,.004,.013)*(.6+key))+sunFill;
        c+=.08*(.43+key)*uAmbient*albedo;
    }else if(m==3||m==6){
        c=uRoom*diffuse*(.055+.20*key+.36*sq(trim))*vec3(.55,.75,1.16);
        c+=uAmbient*(.008+.052*pow(trim,4.));
        c+=uRoom*vec3(.021,.026,.038)*pow(sat(dot(reflect(d,n),vec3(-.64,-.68,.35))),16.);
    }else if(m==4){
        c=uRoom*diffuse*(.42+.34*key)+uAmbient*(.008+.024*key);
    }else if(m==5){
        float rim=sq(trim)*(.12+.88*sat(-n.y));
        c=uRoom*(diffuse*.34+vec3(.001,.001,.002));
        if(pos.z<0.) {
            // Backlit shoulders catch the color of the nearest side of the rig.
            // Keep heads in silhouette, with spill falling away into the pit.
            float side=smoothstep(.07,.93,pos.x/uSize.x);
            vec3 spill=mix(uSpillLeft,uSpillRight,side)+.13*uAmbient;
            float distanceToStage=abs(pos.z)/uSize.z;
            float height=1.-smoothstep(.99,1.12,pos.y/uSize.y);
            float crown=sat(-n.y)*(.35+.65*trim);
            float edgeLight=(rim*.61+crown*.088+.003)*height/(1.+1.15*distanceToStage);
            c+=spill*edgeLight;
        }else {
            c+=uAmbient*(.001+rim*.29);
        }
    }else if(m==7)c=uRoom*diffuse*(uBlack?.03:.55);
    else if(m==10){
        // LED wall. Distinguish bright display faces from bare fixture lenses.
        // Compress atmospheric highlights crossing the screen, keeping beams
        // visible while preserving separation between lit and unlit cells.
        float peak=max(light.r,max(light.g,light.b));
        light*=.64/(1.+1.65*peak);
        c=diffuse*(uBlack?0.:4.25)+uRoom*vec3(.0015);
    }
    else c=diffuse*(uBlack?0.:m==9?6.1:2.35)+uRoom*vec3(.0015);
    if(uSteps>=12 && (m==1||m==3||m==6)){
        float visibility=contact(pos,n,viewDepth(z));
        c*=visibility;
    }
    // Premultiplied clouds have already attenuated the other light passes.
    // Their opacity must also occlude scenery and wall emission behind them.
    c=c*(1.-sat(volume.a))+light;
    // Square-root encoded scene radiance retains the toe and bright headroom
    // in an RGBA8 target on devices without filterable floating-point buffers.
    pixel=vec4(sqrt(clamp(c*exp2(uExposure)*.25,0.,1.)),1.);
}
