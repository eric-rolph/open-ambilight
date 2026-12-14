in vec2 vUV;
#ifdef STAGE
flat in int face;
layout(location=1) out vec4 geometry;
#endif
layout(location=0) out vec4 base;
uniform float seconds, amount, detail, gain, sourceMix, mediaAspect;
uniform int look, maskMode, mesh;
uniform vec3 ink, flare, stems;
uniform sampler2D media;
uniform vec4 wallSize;
const float tau = 6.2831853;
float hash(vec2 p){
    vec3 v = fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
    v += dot(v, v.yzx+33.33);
    return fract((v.x+v.y)*v.z);
}
float field(vec2 p) {
    vec2 c=floor(p), f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hash(c),hash(c+vec2(1,0)),f.x),
               mix(hash(c+vec2(0,1)),hash(c+vec2(1)),f.x),f.y);
}
float terrain(vec2 p) {
    float z=0., scale=.55;
    for(int i=0;i<5;i++) {
        z+=field(p)*scale;
        p=mat2(1.65,1.2,-1.2,1.65)*p+vec2(.43,7.1);
        scale*=.49;
    }
    return z;
}
vec3 horizon(vec2 p,float t,vec3 m){
    // A luminous disk in a stratified sky. Parallax grows nearer the viewer.
    vec2 d=p-vec2(.0,.065);
    float r=length(d), sun=.206+.035*m.y;
    float cloud=terrain(p*vec2(2.,6.)-vec2(t*.03,0.));
    vec3 c=mix(ink*.27,flare,sat(.51-.94*p.y-.42*abs(p.x)+.28*cloud));
    c+=flare*(.75+.28*cloud)*exp(-4.*abs(r-sun))+.16*ink*cloud;
    c=mix(c,mix(flare,vec3(1.,.965,.81),sat(.73+p.y)),1.-smoothstep(sun,sun+.002,r));
    vec2 s=p*500.;
    c+=vec3(pow(hash(floor(s)),74.)*pow(sat(1.-2.*length(fract(s)-.5)),2.))*(.6+m.z)*smoothstep(.07,.48,p.y);
    for(int i=0;i<6;i++){
        float k=float(i), a=k/5.;
        float x=p.x*(1.8+detail*2.)+t*(.038+.038*k);
        float crest=terrain(vec2(x,8.*k+6.))-.47;
        float h=-.038-.081*k+abs(p.x)*(.24+.08*sin(k*2.)) + crest*(.35+.09*m.y);
        vec3 ridge=mix(ink*.90+flare*.33,ink*.12,a);
        ridge+=flare*exp(-4.*abs(p.x))*(.8-a*.7);
        ridge*=.75+.25*exp(-18.*abs(p.y-h));
        c=mix(c,ridge,smoothstep(-.002,.002,h-p.y));
    }
    return c;
}
vec3 vortex(vec2 p,float t,vec3 m) {
    p-=vec2(.16*sin(t*.31),.05*cos(t*.63));
    float r=length(p)+.001,theta=atan(p.y,p.x);
    float z=log(r)*3.-t*1.8;
    float a=theta+.44*z+.22*sin(3.*theta+t)+m.y*.44;
    float layers=.5+.5*cos(z*(2.+detail*4.)-2.*cos(3.*a+t*.7));
    float lines=pow(.5+.5*cos(a*17.+.54*sin(z*2.)),7.);
    vec3 color=mix(ink,flare,.5+.5*cos(a*3.+t));
    return color*(.26+1.35*pow(layers,3.)+.46*lines)*smoothstep(.02,.37,r)
      +mix(ink,vec3(1.),m.x*.26)*pow(layers,12.)*(.7+lines)*smoothstep(.05,.2,r);
}
vec3 silk(vec2 p,float t,vec3 m){
    vec3 c=ink*.06;
    float a=p.x*.77+.37*sin(t*.28);
    for(int i=0;i<8;i++){
        float k=float(i)/8.;
        float y=p.y-.19*sin(a*5.+k*1.5+t*.48)-.11*cos(9.*a-2.*k+t*.33)
              -.12*sin(t*.41+3.*a)+.33*(k-.5)+.14*m.y;
        float q=y*(32.+detail*76.);
        vec3 thread=mix(ink,flare,.5+.5*cos(4.*k+3.*p.x+t*.22));
        c+=thread*(.09+.13*m.z)*exp(-abs(y)*6.);
        c+=mix(thread,vec3(1.),.15)*(.54+.42*cos(q*3.)) / (1.+q*q);
    }
    return c;
}
vec3 crystal(vec2 p,float t,vec3 m) {
    float theta=atan(p.y,p.x), r=length(p);
    vec2 q=vec2(cos(theta*6.+.35*t)*.12,r);
    vec3 c=vec3(.0);
    for(int i=0;i<4;i++){
        vec2 uv=fract(q*(3.+detail*3.)+vec2(.03*t,.085*t)-m.y*.09)-.5;
        float ray=abs(abs(uv.x)+abs(uv.y)-.25-.15*sin(t+float(i)+r*8.));
        c+=mix(ink,flare,.5+.5*sin(5.*r-t+float(i)*1.8))*(.04+(.008+.01*m.x)/(ray+.013));
        q=mat2(.86,.5,-.5,.86)*q*1.38;
    }
    return c*smoothstep(.0,.28,r);
}
void main(){
    vec2 uv=vUV;
#ifdef STAGE
    vec2 coord=uv*wallSize.xy;
    vec2 edge=abs(fract(coord)-.5);
    vec2 px=max(fwidth(coord),vec2(.001));
    vec2 border=smoothstep(.5-px,vec2(.5),edge)*min(vec2(1.),.006/px);
    float seam=max(border.x,border.y);
    if(face!=0 || gain==0.){
        geometry=vec4(.5,.5,0.,3./255.);
        base=vec4(vec3(.14,.15,.18)*(1.-.85*max(border.x*px.x,border.y*px.y)/.006),1.);
        return;
    }
    // Approximate openness in preview only. Never punch holes in the feed.
    if(mesh==1 && mod(floor(gl_FragCoord.x)+floor(gl_FragCoord.y),2.)==0.) discard;
    geometry=vec4(.5,.5,0.,8./255.);
#endif
    vec2 p=(uv-vec2(.5))*vec2(2.,-1.);
    vec3 m=amount*stems;
    vec3 color;
    if(look==0) color=horizon(p,seconds,m);
    else if(look==1) color=vortex(p,seconds,m);
    else if(look==2) color=silk(p,seconds,m);
    else color=crystal(p,seconds,m);
    if(sourceMix>0.){
        vec2 q=(uv-.5)*min(vec2(1.),vec2(2./mediaAspect,mediaAspect/2.));
        q+=(1.-sourceMix)*(.04+.06*m.y)*(color.rb-.5);
        vec4 src=texture(media,.5+q);
        color=mix(color,src.rgb,sourceMix*src.a);
    }
    if(maskMode==1 && (abs(p.x)<.13 || (abs(p.x)>.62 && abs(p.x)<.75))) color=vec3(0.);
    if(maskMode==2) color*=smoothstep(.16,.4,length(p*vec2(1.,.83)+vec2(0.,.24)));
    base=vec4(clamp(color*gain*(1.+.15*m.x*(1.-sourceMix)),0.,1.),1.);
#ifdef STAGE
    base.rgb*=1.-seam;
#endif
}
