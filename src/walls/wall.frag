#ifdef EMITTERS
uniform sampler2D cells;
#else
in vec2 vUV;
#endif
#ifdef STAGE
flat in int face;
in vec2 tileCoord;
flat in float tileLevel;
uniform bool usePlot;
layout(location=1) out vec4 geometry;
#endif
layout(location=0) out vec4 base;
uniform float beats, seconds, amount, detail, gain, sourceMix, mediaAspect;
uniform ivec2 patternPair;
uniform vec2 patternWeight;
uniform int look, maskMode, mesh, composite, fitMode;
uniform vec4 photo; // age, random seed, type and gain
uniform vec3 ink, flare, stems;
uniform bool customPalette;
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
// The authored films use a warm glint. Re-coloured films pick up their
// highlights from the operator's flare, including neutral silver and white.
vec3 glintColor(vec3 stock) {
    return customPalette ? mix(flare,vec3(1.),.58) : stock;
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
    c+=glintColor(vec3(1,.85,.66))*exp(-30.*length(d-vec2(-sun*.8,-sun*.6)))*(1.+m.z);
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
        c+=glintColor(vec3(1.,.88,.62))*wave*line(y,.001)*n;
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
    c+=glintColor(vec3(1.,.88,.63))*exp(-abs(p.y+.032)*64.-abs(p.x)*3.)*(1.1+m.x);
    return c;
}
vec3 skyline(vec2 p,float t,vec3 m){
    float y=p.y+.23, sea=step(y,0.);
    vec2 q=vec2(p.x,abs(y));
    q.x+=sea*.024*field(p*vec2(60.,270.)-t*.5);
    vec3 c=sky(p,t)+flare*exp(-q.y*3.6-abs(q.x)*1.4)*1.7;
    float moon=length(q-vec2(.23,.439))-.168;
    c+=flare*exp(-8.*abs(moon));
    c+=glintColor(vec3(1.,.76,.5))*(1.-smoothstep(-.002,.002,moon));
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
// Pattern motion runs on the source beat clock. Use a pixel footprint in
// picture heights so highlights survive in the wide shot and thin out up close.
float stroke(float d,float width,float px){
    return 1.-smoothstep(max(0.,width-px),width+px,abs(d));
}
float stripe(float x){return abs(fract(x+.5)-.5);}
vec3 hot(vec3 tint){return mix(tint,vec3(1.),.78);}
vec3 silk(vec2 p,float t,vec3 m,float px){
    // A luminous thread separates into independent harmonic traces.
    float breath=sin(t*tau/16.);
    float x=p.x, span=.07+.16*detail+.045*breath+.09*m.y;
    vec3 c=vec3(0.);
    for(int i=0;i<16;i++){
        float v=float(i)/15.;
        float u=v-.5;
        float phase=x*(3.4+2.2*detail)+t*tau/12.+u*(1.8+1.4*breath);
        float y=span*sin(phase)+.083*sin(x*7.4-t*tau/8.+u*4.)+u*.16;
        float d=abs(p.y-y);
        float wave=.5+.5*cos(x*4.-t*tau/4.+v*3.);
        vec3 hue=mix(ink,flare,smoothstep(.1,.9,v+.28*sin(phase)));
        float filament=stroke(d,.0026,px)*min(1.,.004/px);
        c+=hue*((.13+.7*wave*wave)*filament+.07*exp(-d*43.));
        float head=stripe(.36*x-t/8.+v*.05);
        c+=hot(hue)*(.55+m.z)*exp(-head*32.)*filament;
    }
    return c*(.8+.25*m.x);
}
vec3 battens(vec2 p,float t,vec3 m,float px){
    // Eight mirrored pairs. Chase from the wings, gather at the centre,
    // then fan back out. Split the bars into dimmable LED cells.
    float q=abs(p.x)*8.;
    float id=floor(q), x=(fract(q)-.5)/8.;
    float wing=.5-.5*cos(t*tau/8.);
    float chase=exp(-abs(id-7.*wing)*1.05);
    float phase=t*tau/4.-id*.69;
    float body=.5+.5*cos(phase);
    float h=.04+.15*body+.22*chase+.05*m.y+.08*m.x;
    float y=abs(p.y);
    float cells=8.+16.*detail;
    float cut=1.-.86*stroke(stripe(p.y*cells)/cells,.003,px);
    float edge=stroke(x,.009+.026*chase+.009*m.x,px);
    float lineY=stroke(y,h,px);
    vec3 hue=mix(ink,flare,.1+.9*chase);
    vec3 c=hue*(.22+.66*body+.75*chase)*edge*lineY*cut;
    c+=hot(hue)*stroke(y-h,.007,px)*stroke(x,.038,px);
    c+=flare*stroke(abs(x)-.052,.002,px)*(.2+.5*body)*lineY;
    c+=hue*(.13+.5*chase)*exp(-54.*abs(x)-24.*max(0.,y-h));
    return c;
}
vec3 slipstream(vec2 p,float t,vec3 m,float px){
    // An articulated V opens from a dark centre. A hot leading edge
    // pulls a train of shorter echoes across each wing.
    vec2 q=abs(p);
    float open=.5-.5*cos(t*tau/16.);
    // Four phrases. Open the chevrons, fold their direction, split
    // the wings into staggered slices, and close them back together.
    float phrase=mod(abs(t),64.);
    float fold=smoothstep(14.,16.,phrase)-smoothstep(46.,48.,phrase);
    float split=smoothstep(30.,32.,phrase)-smoothstep(45.,48.,phrase);
    float pitch=(.34+.34*open+.16*m.y)*(1.-2.*fold);
    float x=q.x-(q.y-.24)*pitch;
    float rate=2.+floor(3.*detail);
    float bank=floor(q.y*8.);
    float u=x*rate-t*.5-.16*m.x+split*(.5*mod(bank,2.)+.09*sin(t*1.57+bank));
    float id=floor(u);
    float d=fract(u);
    float edge=(d-.38)/rate;
    float major=mod(id,3.)<.5?1.:0.;
    float w=min(.33/rate,.029+.026*major+.022*m.x);
    vec3 hue=mix(ink,flare,.15+.8*major);
    float seam=1.-stroke(p.y,.009+.024*open,px);
    float aperture=smoothstep(.014,.075,q.x-.07*open);
    float cut=stroke(edge,w,px);
    vec3 c=hue*cut*(.75+.38*major+.25*m.y);
    c+=hot(hue)*stroke(edge-w,.006,px);
    c+=hue*stroke(edge-min(.105,.51/rate),.005,px)*(.6+.4*m.z);
    c+=hue*.30*exp(-30.*max(0.,abs(edge)-w));
    float tracer=abs(q.y-(.05+.38*open));
    c+=hot(flare)*stroke(tracer,.003,px)*(.22+.7*cut);
    return c*seam*aperture*(1.-split*stroke(stripe(q.y*8.)/8.,.006,px));
}
vec3 rotor(vec2 p,float t,vec3 m,float px){
    // Two counter-rotating layers of louvers and a black circular iris.
    float r=length(p), a=atan(p.y,p.x+.00001)/tau;
    float fan=8.+4.*floor(3.*detail);
    float pupil=.13+.045*sin(t*tau/8.)+.08*m.x;
    float unwind=.5-.5*cos(t*tau/64.);
    float rotate=.32*sin(t*tau/64.)+.022*sin(t*tau/8.);
    float u=(a+rotate+.18*r*(1.-2.*unwind))*fan;
    float d=stripe(u)*tau*r/fan;
    float open=.5+.5*cos(t*tau/8.);
    float width=r*(.04+.076*open+.036*m.y);
    float tip=.38+.065*cos(3.*(a-rotate)*tau+t*.31)+.035*m.z;
    float band=smoothstep(pupil,pupil+.08,r)*(1.-smoothstep(tip,tip+px*2.,r));
    vec3 hue=mix(ink,flare,.5+.5*cos((a+rotate)*tau*4.+t*tau/8.));
    vec3 c=band*(hue*stroke(d,width,px)+hot(hue)*stroke(d-width,.003,px));
    float rings=stripe((r-pupil)*5.-t*.5);
    float outer=stripe((a-rotate*.8-.13*r)*fan*2.);
    c+=mix(ink,flare,.6)*smoothstep(tip,tip+.05,r)*
        (stroke(outer,.07,px*fan*.5)+.62*stroke(rings,.035,px*5.));
    c+=hot(flare)*stroke(r-pupil,.007,px)+flare*.38*exp(-45.*abs(r-pupil));
    c+=hue*.21*exp(-25.*abs(r-tip));
    return c;
}
vec3 blades(vec2 p,float t,vec3 m,float px){
    // Fold a pair of raked shutters into an X. Each face carries its
    // own incandescent edge and a trail of fine parallel cuts.
    float fold=sin(t*tau/16.);
    float phrase=mod(abs(t),64.);
    float swap=smoothstep(14.,16.,phrase)-smoothstep(46.,48.,phrase);
    float fan=smoothstep(30.,32.,phrase)-smoothstep(58.,60.,phrase);
    vec2 q=vec2(abs(p.x),p.y);
    q.y=mix(q.y,abs(q.y),swap);
    q.x=mix(q.x,abs(q.x-.5)+.25,fan);
    vec3 c=vec3(0.);
    for(int i=0;i<2;i++){
        float side=i==0?1.:-1.;
        float travel=q.x+.24*fold;
        float skew=.76+.34*fold+.1*m.y;
        float axis=travel+side*q.y*skew;
        float stepper=axis*(1.4+.7*detail)-t*.25-.09*m.x;
        float d=fract(stepper+.5)-.5;
        float level=.5+.5*sin((side*q.y+q.x)*5.+t*tau/4.);
        float width=.06+.13*level+.06*m.x;
        float cap=smoothstep(.035,.22,q.x+side*q.y*.55+.04);
        float solid=stroke(d,width,px*2.);
        vec3 hue=mix(ink,flare,.13+.75*level);
        float blaze=stroke(d-width,.018,px*2.);
        float comb=stroke(stripe((d+.32)*16.),.09,px*28.)*stroke(d+.32,.1,px*2.);
        c+=cap*(hue*(solid*(.42+.64*level)+.48*comb+.26*exp(-13.*abs(d-width)))+hot(hue)*blaze);
    }
    return c;
}
// Keep the travelling refraction and the contrast between neighbouring
// facets. An explicit pair replaces the spectrum, never just tints it.
vec3 foil(float phase,float facet,float spectralWeight){
    if(customPalette){
        float wave=.5+.5*cos(tau*phase);
        float band=smoothstep(.24,.76,mix(facet,wave,spectralWeight));
        return mix(ink,flare,band)*(.82+.18*abs(2.*wave-1.));
    }
    vec3 spectrum=.5+.5*cos(tau*(phase+vec3(0.,.66,.33)));
    return mix(mix(ink,flare,facet),spectrum*spectrum,spectralWeight);
}
vec3 prism(vec2 p,float t,vec3 m,float px){
    // Nested facets split into a spectrum. The four corner vanishing
    // points move together, keeping the central silhouette legible.
    float cycle=.5-.5*cos(t*tau/16.);
    vec2 q=abs(p);
    q=abs(turn(.82*cycle)*q);
    float s=q.x+.78*q.y;
    float r=max(q.x,q.y);
    float dist=mix(s,1.21*r,.32+.28*sin(t*tau/8.));
    float k=3.+floor(detail*4.);
    float u=dist*k-t*.5-.16*m.x;
    float edge=stripe(u)/k;
    float facet=.5+.5*cos(9.*(q.x-q.y)+t*tau/4.);
    vec3 hue=foil(dist*.84-t/16.,facet,.66);
    float w=.011+.029*facet+.014*m.y;
    vec3 c=hue*(1.32*stroke(edge,w,px)+.45*exp(-edge*29.));
    c+=hot(hue)*stroke(edge-w,.004,px)*(.42+.68*facet);
    c+=hue*.75*stroke(stripe(u-.37)/k,.004,px);
    return c*smoothstep(.03,.13,dist);
}
// Umbra. Refract the horizon through a glass moon. The same silhouette
// returns over the piano break and sinks away with the final plucks.
vec3 umbra(vec2 p,float t,vec3 m,float px){
    float arc=t*tau/32.;
    float swell=.5-.5*cos(arc);
    float radius=.197+.084*swell+.025*m.y;
    float surface=-.185;
    float dy=p.y-surface;
    float reflection=1.-step(0.,dy);
    vec2 q=vec2(p.x,abs(dy)+surface);
    float ripple=field(vec2(q.x*41.+t*.41,dy*295.-t*1.1))-.5;
    q+=reflection*ripple*vec2(.16,.045)*(.22+3.*abs(dy));
    vec2 d=q-vec2(.074*sin(arc),.068+.085*sin(arc));
    float l=length(d),rim=l-radius;
    vec2 normal=d/max(.001,l);
    float phase=dot(normal,vec2(sin(arc),-cos(arc)));
    float crescent=smoothstep(-.78,.83,phase);
    float lens=sqrt(max(0.,1.-sq(l/radius)));
    float body=1.-smoothstep(-px,px,rim);
    vec2 u=mix(q,d*vec2(-.88,-1.15)*(.46+lens)+vec2(0.,.063),body);
    vec3 tint=mix(ink,flare,crescent);
    vec3 c=ink*(.018+.17*exp(-abs(dy)*12.-abs(p.x)*2.));
    c+=stars(p-vec2(.001*t,0.),46.)*.58*(1.-body)*smoothstep(.0,.26,p.y);
    c+=tint*(.18+.32*crescent)*exp(-abs(rim)*7.);
    c=mix(c,.015*ink+(1.-lens)*tint*(.22+.54*crescent),body);
    // A harp of points sweeps in front of the horizon. Neighboring strands
    // use the same trajectory and split on the upper melodic line.
    float bend=.062*sin(u.x*5.-arc*3.)+.057*sin(u.x*2.9+arc*2.);
    for(int i=0;i<6;i++){
        float f=float(i)/5.;
        float wave=u.x*4.+f*1.72+arc*2.;
        float h=bend+.048*sin(wave)-.085+f*(.082+.06*m.z);
        float r=abs(u.y-h);
        float glint=.5+.5*cos(wave*1.25+arc*2.);
        float band=stroke(r,.002,px)*min(1.,.005/px);
        float point=stripe(u.x*(27.+detail*33.)+t*.23+3.*f);
        vec3 silkTint=mix(ink,flare,f);
        c+=silkTint*(.13+.83*glint)*(.62*band+.068*exp(-r*34.));
        c+=hot(silkTint)*band*stroke(point,.054,px*32.)*glint;
    }
    c+=tint*(.18+.82*crescent)*exp(-abs(rim)*48.);
    c+=hot(tint)*stroke(rim,.0026+.002*m.z,px)*(.47+.82*crescent);
    c+=flare*exp(-abs(dy)*42.-abs(p.x)*2.4);
    c+=hot(flare)*stroke(dy,.002,px)*exp(-sq(p.x)*7.);
    return c*mix(1.,(.38+.35*ripple)*exp(-2.5*abs(dy)),reflection);
}

// Vault. Nested, cropped facets race outwards, then flatten into a
// diamond and fan out over four phrases. The central portal stays open.
vec3 vault(vec2 p,float t,vec3 m,float px){
    float cycle=t*tau/64.;
    float drift=.5-.5*cos(cycle);
    vec2 origin=vec2(.16*sin(cycle*2.),.055*sin(cycle*3.));
    vec2 ray=p-origin;
    float r=length(ray);
    vec3 c=ink*.06*exp(-r*3.);
    float lift=.5+.5*sin(cycle*4.);
    float spread=.11+.17*drift+.024*m.y;
    for(int i=0;i<8;i++){
        // Wrap each shell beyond the camera or behind the dark pupil.
        float u=fract((float(i)+t*.5)/8.);
        float a=.44*sin(u*5.-cycle*2.)+.78*drift;
        float z=.063*exp2(4.98*u);
        vec2 q=abs(turn(a)*ray);
        float diag=dot(q,vec2(.707107))-z;
        float cap=max(q.x,q.y)-z*(1.12+.3*lift);
        float d=max(diag,cap);
        float major=.5+.5*cos((u*4.+t*.125)*tau);
        float w=z*(.029+.06*major+.026*m.x);
        float face=step(cap,diag);
        float edge=(q.x-q.y)/z;
        float shine=pow(.5+.5*cos(edge*3.5+u*8.-cycle*4.),6.);
        float cut=stroke(d,w,px);
        float fade=smoothstep(.04,.34,u)*(1.-smoothstep(.83,1.,u));
        float seam=stroke(d-w,.003+.003*m.x,px);
        float chisel=stroke(d+w*2.,.0017,px)*detail;
        vec3 tint=mix(ink,flare,.12+.56*face+.24*major);
        float lobe=clamp(.38+.54*edge*sign(q.x-q.y),0.,1.);
        c+=fade*(tint*(cut*(.22+.8*shine+.22*face)+.42*chisel+.34*exp(-abs(d)*21.))+
                hot(tint)*(seam*(.21+.65*major)+.67*shine*cut))*lobe;
    }
    float mask=smoothstep(spread*.39,spread,r);
    return c*mask+ink*exp(-abs(r-spread*.76)*21.)*.16;
}

// Duplex. Two edge banks trade a travelling impulse. Subdivision lines
// taper toward a quiet center, with a second, delayed colour in each bank.
vec3 duplex(vec2 p,float t,vec3 m,float px){
    float side=step(0.,p.x);
    float x=abs(p.x);
    float carrier=t*tau/8.+side*tau*.5;
    float talk=.5+.5*cos(carrier);
    float count=13.+floor(16.*detail);
    float id=floor(x*count);
    float cell=(id+.5)/count;
    float d=abs(cell-x);
    float attack=exp(-sq((cell-(.5+.36*sin(carrier)))*7.));
    float wave=.5+.5*cos(cell*17.+carrier*2.);
    float level=.045+.16*wave*wave*talk+.22*attack+.08*m.x;
    float bloom=abs(p.y-.056*sin(carrier+cell*6.)*(1.-m.y));
    float y=abs(p.y);
    vec3 tint=mix(ink,flare,side);
    vec3 reply=mix(flare,ink,side);
    float cut=stroke(d,.29/count,px);
    float bar=stroke(bloom,level,px)*cut;
    float band=stroke(bloom-level,.005,px)*cut;
    float gate=smoothstep(.045,.11,x);
    vec3 c=tint*(bar*(.13+.69*talk+.55*attack)*(.25+.75*stroke(stripe(p.y*28.),.32,px*28.))+
        .22*exp(-max(0.,bloom-level)*29.-d*60.));
    c+=hot(tint)*band;
    c+=reply*cut*(.3+.7*wave)*stroke(bloom-level-.039,.009,px);
    c+=tint*stroke(y-.424,.002,px)*cut*(.21+attack);
    c+=mix(tint,hot(tint),attack)*stroke(y,.0025,px);
    return c*gate;
}

// Crown. Chromatic foils twist about a ring. Each petal is shaded
// across its own normal, so a single light runs around the perimeter.
vec3 crown(vec2 p,float t,vec3 m,float px){
    float cycle=t*tau/32.;
    vec2 q=p*vec2(.76+.17*cos(cycle*2.),1.);
    float r=length(q);
    float angle=atan(q.y,q.x+.00001)/tau;
    float petals=6.+2.*floor(detail*4.);
    float fan=.5-.5*cos(cycle*2.);
    vec3 c=vec3(0.);
    for(int i=0;i<3;i++){
        float k=float(i);
        float spin=angle+.057*k+.10*sin(cycle*2.-k);
        float f=spin*petals+k*.07+(r-.3)*(1.7+1.9*fan);
        float twist=.5+.5*cos(tau*f);
        float inner=.108+k*.098+.026*m.y;
        float outer=inner+(.111+.196*fan+.066*m.x)*(.26+.74*twist);
        float bevel=abs(r-outer);
        float gate=smoothstep(inner,inner+.05,r);
        float metal=stroke(r,outer,px)*gate;
        float gleam=pow(.5+.5*cos(4.*tau*spin+cycle*4.+sin(f*tau)),5.);
        vec3 tint=foil(spin+r*.7-cycle/tau,twist,.72);
        vec3 face=tint*(.11+.4*twist+.68*gleam)+hot(tint)*(.23*gleam);
        c=mix(c,face,metal);
        c+=gate*(tint*(.29*exp(-bevel*31.)+.79*stroke(bevel,.006,px))+
           hot(tint)*stroke(bevel,.002,px)*(.37+gleam));
    }
    return c;
}

vec3 flashLight(vec2 p) {
    float age=photo.x,seed=photo.y;
    vec3 cold=vec3(.84,.94,1.);
    float blast=exp(-max(0.,age-.055)*14.);
    if(photo.z==6.){
        // One synchronized shutter opening on selected cabinet columns.
        // Each strip decays once, with a short tail in the neighbouring cells.
        float x=abs(p.x)*8., bank=floor(x);
        float d=abs(fract(x)-.5);
        float gate=mod(bank+seed,3.)<1.?0.:1.;
        float core=1.-smoothstep(.26,.39,d);
        float peak=exp(-max(0.,age-.065)*20.);
        vec3 strip=hot(cold)*peak*gate*(1.9*core+.28);
        return strip+mix(flare,cold,.65)*(.11+.38*gate)*exp(-age*7.);
    }
    if(photo.z==7.){
        // A single exposure scattered across individual pixel clusters.
        vec2 cell=(p+vec2(1.,.5))*16.;
        vec2 key=floor(cell)+seed;
        float level=hash(key);
        vec2 d=abs(fract(cell)-.5);
        float tile=1.-smoothstep(.37,.49,max(d.x,d.y));
        float peak=exp(-max(0.,age-.06)*(8.+23.*hash(key+8.)));
        return mix(cold,hot(flare),hash(key-3.))*peak*
               (2.25*tile*smoothstep(.55,.80,level)+.23*level);
    }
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
            float radius=length(q)*mix(4.6,10.,hash(key+3.));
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
// A loop containing all effects can be unrolled into a very expensive
// program by D3D11. Coalesce identical looks and shade each at most once.
float weightFor(int i){
    return (look==i?max(0.,1.-patternWeight.x-patternWeight.y):0.)
        +(patternPair.x==i?patternWeight.x:0.)
        +(patternPair.y==i?patternWeight.y:0.);
}
void main(){
#ifdef EMITTERS
    ivec2 loc=ivec2(gl_FragCoord.xy)/4*ivec2(2,1);
    vec4 h=texelFetch(cells,loc,0);
    vec2 v=texelFetch(cells,loc+ivec2(1,0),0).xy;
    vec2 uv=h.xy+mat2(h.zw,v)*(fract(gl_FragCoord.xy*.25)-.5);
#else
    vec2 uv=vUV;
#endif
#ifdef STAGE
    vec2 coord=usePlot ? tileCoord : uv*wallSize.xy;
    vec2 edge=abs(fract(coord)-.5);
    vec2 px=max(fwidth(coord),vec2(.001));
    vec2 border=smoothstep(.5-px,vec2(.5),edge)*min(vec2(1.),.006/px);
    float seam=max(border.x,border.y);
    if(face!=0 || gain==0. || tileLevel==0.){
        geometry=vec4(.5,.5,0.,3./255.);
        base=vec4(vec3(.14,.15,.18)*(1.-.85*max(border.x*px.x,border.y*px.y)/.006),1.);
        return;
    }
    // Approximate openness in preview only. Never punch holes in the feed.
    if(mesh==1 && mod(floor(gl_FragCoord.x)+floor(gl_FragCoord.y),2.)==0.) discard;
    geometry=vec4(.5,.5,0.,10./255.);
    if(look==-1){
        // Final desk RGB already includes fade, balance, master and blackout.
        base=vec4(texture(media,uv).rgb*(1.-seam),1.);
        return;
    }
#endif
    vec2 p=(uv-vec2(.5))*vec2(2.,-1.);
    vec3 m=amount*stems;
    float pixel=max(.0001,.55*max(fwidth(p.x),fwidth(p.y)));
    vec3 color=vec3(0.);
    float w;
    w=weightFor(0); if(w>0.) color+=w*horizon(p,seconds,m);
    w=weightFor(1); if(w>0.) color+=w*arcade(p,seconds,m);
    w=weightFor(2); if(w>0.) color+=w*dust(p,seconds,m);
    w=weightFor(3); if(w>0.) color+=w*gravity(p,seconds,m);
    w=weightFor(4); if(w>0.) color+=w*skyline(p,seconds,m);
    w=weightFor(5); if(w>0.) color+=w*aurora(p,seconds,m);
    w=weightFor(6); if(w>0.) color+=w*silk(p,beats,m,pixel);
    w=weightFor(7); if(w>0.) color+=w*battens(p,beats,m,pixel);
    w=weightFor(8); if(w>0.) color+=w*slipstream(p,beats,m,pixel);
    w=weightFor(9); if(w>0.) color+=w*rotor(p,beats,m,pixel);
    w=weightFor(10); if(w>0.) color+=w*blades(p,beats,m,pixel);
    w=weightFor(11); if(w>0.) color+=w*prism(p,beats,m,pixel);
    w=weightFor(12); if(w>0.) color+=w*umbra(p,beats,m,pixel);
    w=weightFor(13); if(w>0.) color+=w*vault(p,beats,m,pixel);
    w=weightFor(14); if(w>0.) color+=w*duplex(p,beats,m,pixel);
    w=weightFor(15); if(w>0.) color+=w*crown(p,beats,m,pixel);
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
    if(photo.w>0.) {
        // Leave black between the white blades, even over a bright source.
        if(photo.z>=6.) color*=1.-.88*photo.w*exp(-max(0.,photo.x-.07)*14.);
        color+=photo.w*flashLight(p);
    }
    if(maskMode==1 && (abs(p.x)<.13 || (abs(p.x)>.62 && abs(p.x)<.75))) color=vec3(0.);
    if(maskMode==2) color*=smoothstep(.16,.4,length(p*vec2(1.,.83)+vec2(0.,.24)));
    base=vec4(clamp(color*gain*(1.+.15*m.x*(1.-sourceMix)),0.,1.),1.);
#ifdef EMITTERS
    // Black beyond the authored image. Keep derivatives continuous at its edge.
    if(any(lessThan(uv,vec2(0.))) || any(greaterThan(uv,vec2(1.)))) base=vec4(0.,0.,0.,1.);
#endif
#ifdef STAGE
    base.rgb*=tileLevel*(1.-seam);
#endif
}
