in vec2 vUV;
#ifdef STAGE
flat in int face;
layout(location=1) out vec4 geometry;
#endif
layout(location=0) out vec4 base;
uniform float seconds, amount, detail, gain, sourceMix, mediaAspect;
uniform int look, maskMode, mesh, composite, fitMode;
uniform vec4 photo; // age, random seed, type and gain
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
// Coordinates are in picture heights. Preserve a central sight line across
// looks, so the wall still reads through a moving rig.
float line(float d,float width) {return width/(width+abs(d));}
mat2 turn(float x) {float a=cos(x),b=sin(x);return mat2(a,b,-b,a);}
float stars(vec2 p,float scale) {
    vec2 g=p*scale, q=fract(g)-.5;
    float n=hash(floor(g));
    return smoothstep(.925,1.,n)*exp(-dot(q,q)*95.);
}
vec3 sky(vec2 p,float t) {
    float cloud=terrain(p*vec2(2.6,5.)+vec2(.04*t,-.1));
    return ink*(.025+.64*cloud*cloud)+(.6*stars(p,99.)+.25*stars(p+.2,210.))*smoothstep(-.07,.29,p.y);
}
vec3 horizon(vec2 p,float t,vec3 m) {
    float y=p.y+.162;
    float sea=step(y,0.);
    vec2 q=vec2(p.x,abs(y)-.162);
    float ripple=field(p*vec2(24.,345.)+vec2(t*.56,t*.8))-.5;
    q+=sea*ripple*vec2(.11,.05)*(1.-y*2.);
    vec2 d=q-vec2(0.,.088);
    float r=length(d), sun=.188+.018*m.y;
    float a=atan(d.y,d.x);
    float cloud=terrain(q*vec2(2.,7.)+vec2(t*.04,.7));
    vec3 c=sky(q,t)+flare*(.48+cloud)*exp(-abs(y)*4.-abs(q.x)*1.5);
    float rays=field(vec2(a*(15.+25.*detail),2.-t*.13));
    float rim=abs(r-sun);
    c+=flare*((.7+rays)*exp(-rim*8.)+2.2*exp(-rim*(32.-18.*rays)));
    c=mix(c,ink*(.04+.18*cloud+.18*r),1.-smoothstep(sun-.002,sun,r));
    c+=(.6*flare+.4)*line(rim,.003)*2.4;
    c+=vec3(1,.85,.66)*exp(-30.*length(d-vec2(-sun*.8,-sun*.6)))*(1.+m.z);
    for(int i=0;i<4;i++) {
        float k=float(i),x=q.x*(2.+detail*2.)+t*(.022+.034*k);
        float h=abs(p.x)*(.44-.056*k)+.36*(terrain(vec2(x,9.*k+7.))-.49)-.045-.041*k;
        vec3 rock=(.56*ink+.85*flare*exp(-2.*abs(p.x)))*exp(-k*.93);
        c=mix(c,rock,smoothstep(-.002,.002,h-abs(y)));
    }
    c=mix(c,c*max(.05,.57+ripple)+flare*pow(max(0.,2.*ripple),4.)*exp(-p.x*p.x*9.),sea);
    return c;
}
vec3 arcade(vec2 p,float t,vec3 m) {
    // Receding vaulted frames and their broken reflections.
    float floorY=p.y+.09;
    float floorMask=step(floorY,0.);
    p.y=abs(floorY)-.09;
    p.x+=floorMask*.036*(field(p*vec2(16.,360.)+t*.75)-.5);
    vec2 eye=vec2(.19*sin(t*.37),.045+.065*sin(t*.5));
    vec2 ray=p-eye;
    vec3 c=ink*(.05+.4*exp(-6.*length(ray)));
    for(int i=0;i<13;i++){
        float u=fract((float(i)-t*.91)/13.);
        float z=1.+u*19.;
        vec2 b=ray*z+eye+vec2(.68*sin(u*6.+t*.37),.11*cos(u*9.+t*.5));
        float edge=max(abs(b.x)-1.45,max(b.y-.96,(abs(b.x)+b.y-1.91)*.707));
        float bright=.24+.76*pow(.5+.5*sin(u*18.-t*1.8),3.);
        vec3 tint=mix(ink,flare,.5+.5*cos(u*10.+t*.6));
        float ld=abs(edge);
        c+=tint*(1.-smoothstep(.6,1.,u))*bright*(.78*exp(-ld*4.)+2.*line(ld,.014+.026*m.x));
        c+=vec3(1.)*bright*exp(-ld*88.)*(1.+m.z);
    }
    float fins=abs(fract(atan(ray.y,abs(ray.x))*(8.+detail*14.))-.5);
    c+=flare*line(fins,.023)*.8*smoothstep(.25,1.,abs(ray.x));
    return c*mix(1.,.29+.4*field(p*vec2(11.,360.)-t),floorMask);
}
vec3 dust(vec2 p,float t,vec3 m) {
    // Tilted constellations of individual points climbing out of a dark valley.
    vec3 c=ink*.026;
    for(int i=0;i<9;i++){
        float k=float(i)/9.;
        float h=.24*sin(3.*p.x+t*.38+k*4.)+.105*sin(7.*p.x-t*.4+k*6.)+.24*(k-.5);
        float y=p.y-h-.11*m.y;
        float scale=(58.+detail*64.)*(1.-k*.6);
        vec2 g=vec2(p.x+t*.035*(1.+k),y)*scale;
        float n=hash(floor(g)+k*67.);
        vec2 d=fract(g)-.5;
        float dotLight=exp(-dot(d,d)*(22.+50.*n));
        float wave=exp(-abs(y)*(9.+3.*k));
        vec3 tint=mix(ink,flare,smoothstep(-.7,.7,sin(4.*p.x+t*.45+2.*k)));
        c+=tint*wave*(.09+dotLight*(.35+3.6*n*n)*(1.+.65*m.x));
        c+=vec3(1.,.88,.62)*wave*line(y,.001)*n;
    }
    return c;
}
vec3 gravity(vec2 p,float t,vec3 m) {
    p=turn(.22+.19*sin(t*.25))*p;
    float r=length(p),rs=.147+.02*m.y;
    vec2 bent=p*(1.-rs*rs/max(.001,r*r));
    vec3 c=sky(bent,t)*.82;
    float a=atan(p.y,p.x);
    float bend=.21*exp(-sq(3.8*p.x));
    float y=p.y-bend*sign(p.y);
    float d=length(vec2(p.x,4.8*y));
    float rings=terrain(vec2(d*(20.+21.*detail),t*.22+sin(a)*1.4));
    float band=exp(-abs(y)*13.-d*1.65);
    c+=mix(ink,flare,.5+.5*cos(4.*d+t*.54))*band*(.23+7.*rings*rings);
    c+=flare*line(p.y+.018*sin(4.*p.x+t*.35),.009)*1.4;
    c+=ink*.5*exp(-4.*abs(r-rs));
    c*=smoothstep(rs-.004,rs+.006,r);
    c+=mix(flare,vec3(1.),.32)*line(r-rs,.003)*2.;
    c+=vec3(1.,.88,.63)*exp(-abs(p.y+.032)*64.-abs(p.x)*3.)*(1.1+m.x);
    return c;
}
vec3 skyline(vec2 p,float t,vec3 m){
    float y=p.y+.23, sea=step(y,0.);
    vec2 q=vec2(p.x,abs(y));
    q.x+=sea*.024*field(p*vec2(60.,270.)-t*.5);
    vec3 c=sky(p,t)+flare*exp(-q.y*3.6-abs(q.x)*1.4)*1.7;
    float moon=length(q-vec2(.23,.439))-.168;
    c+=flare*exp(-8.*abs(moon));
    c+=vec3(1.,.76,.5)*(1.-smoothstep(-.002,.002,moon));
    for(int i=0;i<5;i++) {
        float k=float(i), x=(q.x+t*(.008+.006*k))*(24.-3.8*k);
        float id=floor(x), seed=hash(vec2(id,k));
        float height=.085+.55*seed*seed+.07*abs(q.x)-.052*k;
        float dx=abs(fract(x)-.5);
        height+=.06*step(dx,.29)+.12*step(dx,.015)*step(.71,seed);
        if(q.y<height){
            vec2 g=vec2(x*9.,q.y*(130.-18.*k));
            float lit=step(.88-.28*detail,hash(floor(g)+12.*k));
            float window=lit*step(.28,fract(g.y))*step(.31,fract(g.x));
            vec3 tint=mix(ink,flare,hash(vec2(id,12.+k)));
            c=(.18*ink+.32*flare)*exp(-k*.81)+tint*window*(.45+seed);
            c+=tint*(.68+m.y)*step(dx,.44)*step(.395,dx)*step(.64,seed);
            c+=flare*.42*line(height-q.y,.002);
        }
    }
    return c*mix(1.,.14+.6*field(p*vec2(19.,260.)-t),sea);
}
vec3 aurora(vec2 p,float t,vec3 m) {
    vec3 c=sky(p,t);
    for(int i=0;i<16;i++){
        float k=float(i)/16.;
        float x=p.x*(1.+1.5*k)+.18*sin(t*.27+k*6.);
        float f=field(vec2(x*4.+t*.23,k*2.));
        float y=p.y-.15*(k-.3)-.19*sin(4.*x+t*.36)-.21*f+.17;
        float filament=field(vec2(x*(70.+detail*160.),k*6.+t*.45));
        vec3 tint=mix(ink,flare,sat(.5+.56*cos(x*3.+k*5.+t*.43)));
        c+=tint*filament*(.36+.61*m.z)*exp(-max(0.,y)*7.-max(0.,-y)*70.);
    }
    float h=terrain(vec2(p.x*3.+t*.045,8.))*.44-.51;
    return mix(c,ink*.038,smoothstep(-.003,.003,h-p.y));
}
vec3 flashLight(vec2 p) {
    float age=photo.x,seed=photo.y;
    vec3 cold=vec3(.84,.94,1.);
    float blast=exp(-max(0.,age-.055)*14.);
    if(photo.z==2.){
        // A bank of press cameras with diffraction spikes and horizontal halation.
        vec3 light=vec3(0.);
        for(int i=0;i<12;i++){
            // Stratify the sources across the width but use continuous height.
            // Allow glints to cross both the section and cabinet boundaries.
            vec2 key=vec2(seed,float(i));
            vec2 pos=vec2((float(i)+hash(key))/6.-1.,hash(key+8.)*.86-.43);
            vec2 q=p-pos;
            float r=hash(key-4.),dt=age-r*.105;
            float power=step(0.,dt)*exp(-max(0.,dt-.03)*16.);
            float radius=length(q)*mix(7.,17.,hash(key+3.));
            vec2 d=turn(.56+.48*r)*q;
            float glint=exp(-min(abs(d.x),abs(d.y))*460.-radius*2.7);
            float streak=exp(-abs(q.y)*720.-abs(q.x)*13.);
            vec3 tint=mix(cold,vec3(1.,.87,.74),r);
            light+=tint*power*(.86*glint+streak+3.7*exp(-radius*5.)+.42*exp(-radius));
        }
        return light+blast*.13*cold;
    }
    if(photo.z==3.)return cold*blast*(.06+1.45*smoothstep(.18,.78,abs(p.x)));
    if(photo.z==4.)return mix(cold,vec3(1.),.5)*blast*(.24+1.9*exp(-dot(p,p)*4.));
    float dt=age-.20*(.5+.5*p.x*sign(sin(seed)+.001));
    return cold*step(0.,dt)*exp(-max(0.,dt-.028)*18.)*(.4+.74*step(.13,fract(p.x*8.)));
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
    else if(look==1) color=arcade(p,seconds,m);
    else if(look==2) color=dust(p,seconds,m);
    else if(look==3) color=gravity(p,seconds,m);
    else if(look==4) color=skyline(p,seconds,m);
    else color=aurora(p,seconds,m);
    if(sourceMix>0.){
        vec2 ratio=vec2(2./mediaAspect,mediaAspect/2.);
        vec2 q=(uv-.5)*(fitMode==1?max(vec2(1.),ratio):min(vec2(1.),ratio));
        if(fitMode==2) q.x=abs(q.x)*2.-.5;
        vec4 src=texture(media,.5+q);
        if(max(abs(q.x),abs(q.y))>.5) src=vec4(0.);
        vec3 over=src.rgb;
        if(composite==1) over=1.-(1.-clamp(color,0.,1.))*(1.-src.rgb);
        if(composite==2) over=color+src.rgb;
        if(composite==3) over=mix(ink*.11,flare,dot(src.rgb,vec3(.2126,.7152,.0722)));
        color=mix(color,over,sourceMix*src.a);
    }
    if(photo.w>0.) color+=photo.w*flashLight(p);
    if(maskMode==1 && (abs(p.x)<.13 || (abs(p.x)>.62 && abs(p.x)<.75))) color=vec3(0.);
    if(maskMode==2) color*=smoothstep(.16,.4,length(p*vec2(1.,.83)+vec2(0.,.24)));
    base=vec4(clamp(color*gain*(1.+.15*m.x*(1.-sourceMix)),0.,1.),1.);
#ifdef STAGE
    base.rgb*=1.-seam;
#endif
}
