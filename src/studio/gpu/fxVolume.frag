flat in vec4 origin,power,flow;
flat in vec3 center,extent;
in vec2 uv;
uniform sampler2D uDepth;
uniform vec3 uAmbient;
uniform float uScale;
uniform int uSteps;
out vec4 outColor;

// Interpolate adjacent slices of a tileable 128x128 field. Offset each
// octave in another direction to keep the rising curls three-dimensional.
float field(vec3 p) {
    vec3 f=fract(p);
    vec3 u=f*f*(3.-2.*f);
    vec3 cell=floor(p);
    vec2 q=cell.xy+u.xy+cell.z*vec2(37.,23.)+.5;
    return mix(noise2(q),noise2(q+vec2(37.,23.)),u.z);
}
float eddy(vec3 p) {
    float low=field(p);
    p=p.yzx*2.17+vec3(7.,-13.,2.)+low*1.25;
    float mid=field(p);
    return .56*low+.29*mid+.15*field(p.zxy*2.24+mid*1.6);
}

void main() {
    vec3 view=viewVector(uv);
    float surface=viewDepth(texture(uDepth,uv).r);
    vec3 ray=view/extent;
    vec3 start=(uEye-center)/extent;
    vec3 inv=1./(ray+vec3(1e-9));
    vec3 mid=-start*inv, radius=abs(inv);
    vec3 lob=mid-radius, hib=mid+radius;
    float entry=max(max(lob.x,lob.y),max(lob.z,0.));
    float exitT=min(min(hib.x,hib.y),min(hib.z,surface));
    if(exitT<=entry)discard;

    int k=int(origin.w);
    float stepT=(exitT-entry)/float(uSteps);
    float dx=length(ray)*stepT;
    float sec=flow.x;
    float phase=flow.w*47.;
    float amount=flow.z;
    vec3 color=power.rgb;
    float level=power.a;
    float density=0.;
    vec3 light=vec3(0.);
    float opacity=0.;
    float jitter=.31+.38*fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00583))));
    vec3 p=start+ray*(entry+jitter*stepT);
    vec3 dp=ray*stepT;
    for(int i=0;i<11;i++) {
        if(i>=uSteps)break;
        vec3 a=p;
        p+=dp;
        float h=sat(.5-.5*a.y);
        float shape=1.-dot(a,a);
        if(k<2) {
            if(shape<=0.)continue;
            vec3 scroll=vec3(-.17,.041,.042)*sec;
            vec3 q=a*vec3(5.4,1.9,2.8)+scroll+phase;
            q.y+=.8*field(q.xzy*.64+vec3(0.,sec*.12,0.));
            float n=eddy(q);
            float mist=smoothstep(.32,.72,n);
            float air=k==0?(.048+2.17*mist*mist):(.28+.95*mist);
            density+=sq(shape)*air*dx;
        } else {
            if(dot(a.xz,a.xz)>1.)continue;
            float flowSpeed=k==2?6.1:4.75;
            // Turbulence is advected upward, with larger eddies toward
            // the head of the plume. Broaden the fringe at the tip.
            vec3 q=vec3(a.x*2.65,h*5.3-sec*flowSpeed,a.z*2.65)+phase;
            float wobble=sin(h*6.2-sec*2.3+phase);
            vec2 axis=a.xz+vec2(.15*wobble,-.13*cos(h*7.-sec*2.+phase))*h;
            float n=eddy(q);
            float r=length(axis);
            if(k==2) {
                float w=.155+.34*smoothstep(.0,.33,h)-.395*smoothstep(.33,.99,h);
                float heat=1.-r/max(.07,w)+(.31+h)*2.21*(n-.48)-.44*h;
                float burn=smoothstep(.014,.52,heat)*(1.-smoothstep(.68,1.,h));
                float hot=sat(heat*1.1-.32*h+.16);
                vec3 flame=mix(color*vec3(1.,.48,.19),color*vec3(1.4,2.,1.15)+vec3(.36,.19,.025),hot);
                flame+=vec3(.8,.67,.34)*sq(hot)*sq(hot);
                light+=flame*burn*(.76+3.7*hot)*dx;
                density+=burn*dx;
            } else {
                float width=.105+.53*pow(h,1.13);
                float body=sat(1.-r/width+(n-.51)*(.42+1.73*h));
                float summit=.68+.26*field(q*.82);
                float mass=smoothstep(.025,.71,body)*(1.-smoothstep(summit-.22,summit+.055,h));
                float scatter=mass*dx*(1.6+.73/(.1+width));
                density+=scatter;
                light+=scatter*(.26+1.12*n+.36*body)*color;
            }
        }
    }
    if(k<2) {
        float depth=density*(.34+1.39*amount)*level;
        opacity=1.-exp(-depth*(k==0?.94:.64));
        vec3 bounce=(k==0?.25:.135)+uAmbient*.93;
        light=color*bounce*opacity*(k==0?1.1:.77);
    } else if(k==3) {
        opacity=1.-exp(-density*level);
        light=light/max(.002,density)*opacity*(.76+.32*amount);
    } else {
        vec3 floorDelta=(uEye+surface*view-origin.xyz)/extent;
        float pool=dot(floorDelta,floorDelta);
        light+=color*.92*exp(-pool*3.4)*(1.-smoothstep(.39,.94,pool));
        light*=level*(.55+.78*amount);
        opacity=level*sat(density)*.47;
    }
    outColor=vec4(light*uScale,opacity);
}
