flat in vec4 power;
flat in vec3 info;
in vec2 uv;
in vec3 world;
uniform sampler2D uDepth;
uniform float uScale,uHaze;
out vec4 outColor;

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
    if(k==4||k==10) {
        float s=uv.y;
        vec2 cloud=vec2(world.x+.36*world.z,world.y+.18*world.x);
        vec2 wind=vec2(.25,-.045)*info.y;
        float density=noise2(cloud*.54+wind);
        density=.58+.59*density+.25*noise2(cloud*2.65+wind*3.4+density);
        float atmosphere=(.36+.94*uHaze)*density*(1.-smoothstep(.72,1.,s));
        if(k==4) {
            float q=abs(uv.x);
            float core=exp(-sq(q*6.2));
            float halo=exp(-sq(q*2.35));
            energy=(core*.86+halo*.13)*atmosphere*(.66+.34*smoothstep(.03,.44,s));
        } else {
            float x=uv.x/max(.001,s);
            float interference=.49+.34*sq(cos(x*18.+info.y*2.))+.17*sq(sin(61.*x-info.y));
            float edge=1.-smoothstep(.74,1.,abs(x));
            energy=.32*interference*atmosphere*edge;
        }
    } else if(k==11) {
        energy=exp(-sq(r*2.6))*.38+exp(-sq(r*8.))*1.3;
        color=mix(color,vec3(1.),.38);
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
