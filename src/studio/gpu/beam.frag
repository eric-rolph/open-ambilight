in vec2 uv;
flat in vec4 src,axis,flux,pattern;
flat in vec3 lens;
uniform sampler2D uDepth,uGeometry;
uniform float uLightScale,uHaze,uTime;
uniform int uSamples;
out vec4 outColor;

#ifdef PHOTOMETRY
flat in vec3 profileFit; // Half beam, half field, fitted exponent.
float distribution(float angle){
    // Sharp cuts can have very large fitted exponents. Keep pow within
    // range once the intensity has dropped below 2^-64.
    float shape=exp2(min(6.,log2(max(1.e-20,angle/profileFit.x))*profileFit.z));
    // Display-only feather beyond the 10% angular anchor.
    return exp2(-shape)*(1.-smoothstep(profileFit.y,1.2*profileFit.y,angle));
}
#endif

#ifdef FRAMING
flat in mat4 blades;

// A blade's straight edge at the gate projects as an oblique plane through
// the cone. Clip the ray before sampling haze so thin openings survive even
// at a single integration step. Keep the penumbra for soft focus or frost.
bool frameSegment(vec3 q,vec3 d,inout vec2 hit){
    vec4 start=blades*vec4(q,1.);
    vec4 rate=blades*vec4(d,0.);
    // Clip both ends in parallel. A near-parallel ray can only be rejected
    // if both of its endpoints lie outside the same half-space.
    vec4 near=start+rate*hit.x;
    vec4 far=start+rate*hit.y;
    if(any(lessThan(max(near,far),vec4(0.))))return false;
    vec4 t=-start/mix(rate,vec4(1.),equal(rate,vec4(0.)));
    vec4 lo=mix(vec4(hit.x),t,lessThan(near,vec4(0.)));
    vec4 hi=mix(vec4(hit.y),t,lessThan(far,vec4(0.)));
    hit.x=max(max(lo.x,lo.y),max(lo.z,lo.w));
    hit.y=min(min(hi.x,hi.y),min(hi.z,hi.w));
    return hit.y>hit.x;
}

float frameMask(vec3 p,float radius,float feather){
    vec4 margins=blades*vec4(p,1.);
    float edge=min(min(margins.x,margins.y),min(margins.z,margins.w));
    return smoothstep(0.,max(.00002,2.*radius*feather),edge);
}
#endif

// Clip the primary ray to the frustum's two end caps and solve the quadratic
// |perp(p)|^2 - (aperture + tan(theta)*axial(p))^2 <= 0. The local origin is
// the point nearest the bulb to keep precision on narrow long-throw optics.
bool segment(vec3 q, vec3 d, float offset, float until, out vec2 hit) {
    float p=dot(q,axis.xyz), k=dot(d,axis.xyz);
    float radius=src.w+axis.w*p;
    float slope=axis.w*k;
    float a=1.-k*k-slope*slope;
    float b=dot(q,d)-p*k-radius*slope;
    float c=dot(q,q)-p*p-radius*radius;
    hit=vec2(-offset,until-offset);
    if(abs(k)<.00001) {
        if(p<0.||p>flux.w)return false;
    } else {
        vec2 cap=vec2(-p,flux.w-p)/k;
        hit=vec2(max(hit.x,min(cap.x,cap.y)),min(hit.y,max(cap.x,cap.y)));
    }
    if(hit.y<=hit.x)return false;
    if(abs(a)<.00001){
        if(abs(b)<.000001)return c<=0.;
        if(b>0.)hit.y=min(hit.y,-c/(2.*b));
        else hit.x=max(hit.x,-c/(2.*b));
    }else{
        float disc=b*b-a*c;
        if(disc<=0.)return a<0.;
        vec2 roots=(-b+vec2(-1.,1.)*sqrt(disc))/a;
        if(a>0.) {
            hit=vec2(max(hit.x,roots.x),min(hit.y,roots.y));
        }else if(k>0.)hit.x=max(hit.x,roots.x);
        else hit.y=min(hit.y,roots.y);
    }
    return hit.y>hit.x;
}

// Radial projection in a rotating frame perpendicular to the lens.
float maskLight(vec4 wheel,vec3 point,float depth,float softness){
    if(wheel.w<.5)return 1.;
    vec2 spot=vec2(dot(point,wheel.xyz),dot(point,cross(axis.xyz,wheel.xyz)))/(src.w+depth*axis.w);
    float r=length(spot);
    float l;
    if(wheel.w<1.5) l=sin(17.*r);
    else if(wheel.w<2.5) l=cos(22.*spot.x);
    else if(wheel.w<3.5) l=.21-length(fract(spot*2.65+.5)-.5);
    else if(wheel.w>5.5 && wheel.w<6.5) {
        // Equilateral outlines defined by their distance from three sides.
        float q=max(-spot.x,.5*spot.x+.8660254*abs(spot.y));
        l=.0375-min(min(abs(q-.0975),abs(q-.255)),abs(q-.4125));
    } else {
        bool squares=wheel.w>6.5;
        float sector=squares ? .52359878 : (wheel.w<4.5? .78539816 : 1.256637);
        float angle=mod(atan(spot.y,spot.x+.000001)+.5*sector,sector)-.5*sector;
        vec2 p=vec2(r*cos(angle),r*sin(angle));
        if(squares) l=.118-max(abs(p.x-.665),abs(p.y));
        else {
            p.x-=.53;
            p.y*=wheel.w<4.5 ? 3.1:1.1;
            l=max(.345-length(p),.10-r);
        }
    }
    float edge=wheel.w<2.5?.10:.023;
    float mask=smoothstep(-edge-softness*.27,edge+softness*.27,l);
    // Dense frost diffuses the image even when a sharp gobo is in focus.
    return mix(.055+.945*mask,.54,mix(softness*.78,1.,lens.z));
}

#ifdef STACKED
flat in vec4 pattern2,pattern3;
#endif
float transmission(vec3 point,float depth,float softness){
    float light=maskLight(pattern,point,depth,softness);
#ifdef STACKED
    // Each ray traverses the masks in series at the same lens coordinate.
    // No extra beams and no second light source at the receiving surface.
    light*=maskLight(pattern2,point,depth,softness);
    if(pattern3.w>.5)light*=maskLight(pattern3,point,depth,softness);
#endif
    return light;
}

float shaftCore(vec3 radial,float radius){
#ifdef PHOTOMETRY
    return distribution(atan(length(radial)*axis.w/max(radius,.00001)));
#else
    float profile=sat(1.-dot(radial,radial)/(radius*radius));
    return profile*mix(.10+.9*sq(profile)*profile,.35+.65*profile,lens.z);
#endif
}

void main(){
    vec3 view=viewVector(uv);
    float mag=length(view);
    vec3 d=view/mag;
    vec3 v=uEye-src.xyz;
    float offset=-dot(v,d);
    vec3 nearest=v+d*offset;
    vec2 hit;
    if(!segment(nearest,d,offset,uPlanes.y*mag,hit))discard;
#ifdef FRAMING
    float feather=.008+.13*lens.x+.21*lens.z;
    if(!frameSegment(nearest,d,hit))discard;
#endif
    // On a house-facing cue the enclosing quad can cover the viewport.
    // Fetch the G-buffer only for rays that really intersect the open cone.
    vec4 geo=textureLod(uGeometry,uv,0.);
    float nearSurface=receiverDepth(uv,view,viewDepth(textureLod(uDepth,uv,0.).r),geo)*mag-offset;
    hit.y=min(hit.y,nearSurface);
    if(hit.y<=hit.x)discard;
    float width=hit.y-hit.x;
    vec3 value=vec3(0.);
    vec3 samplePoint=nearest+d*nearSurface;
    float z=dot(samplePoint,axis.xyz);
    if(abs(nearSurface-hit.y)<.003 && z>.04 && z<=flux.w){
        int type=int(geo.a*255.+.5);
        float r=src.w+z*axis.w;
        float norm2=dot(samplePoint-axis.xyz*z,samplePoint-axis.xyz*z)/(r*r);
        vec3 n=normalize(geo.xyz*2.-1.);
        vec3 incident=normalize(samplePoint);
        float ndl=max(0.,-dot(n,incident));
#ifdef PHOTOMETRY
        // Calibrated direct component. Slant distance and surface normal
        // apply per pixel. Material response, exposure and haze are artistic.
        float spread=min(8.,100./max(.01,dot(samplePoint,samplePoint)));
        float disk=distribution(atan(length(samplePoint-axis.xyz*z),z));
#else
        float spread=1./(1.+sq(z*.86/uSize.y)*.87+.15*r*r);
        float softness=mix(lens.x,1.,lens.z);
        float disk=(1.-smoothstep(.66-.5*softness,1.,norm2))*(1.-.33*norm2);
        // A defocused wash rolls off across its field. Preserve focused
        // shutters and gobo edges instead of blurring the finished picture.
        float wash=pattern.w<.5?smoothstep(.13,.31,axis.w):0.;
        disk=mix(disk,sq(sat(1.-norm2)),max(.9*wash,softness));
#endif
#ifdef FRAMING
        disk*=frameMask(samplePoint,r,feather);
#endif
        float spec=pow(sat(dot(reflect(incident,n),-d)),type==1?22.:8.);
#ifdef PHOTOMETRY
        vec3 bounce=finishAt(uv,type)*ndl+spec*ndl*(type==1?.92:.19);
        float softness=0.;
#else
        vec3 bounce=finishAt(uv,type)*mix(.065,1.,ndl)+spec*ndl*(type==1?.92:.19);
#endif
        float gain=type==1?.64:type==2?1.18:type==5?.07:type>=8?.02:.34;
        value=lens.y*4.3*gain*spread*disk*bounce*transmission(samplePoint,z,softness)*visible(src.xyz,src.xyz+samplePoint);
    }
    if(uHaze>.001) {
        // Integrate scattered radiance over the actual path length inside
        // this cone. Do not step through empty space or through the deck.
        float radiance=0.;
#ifdef STACKED
        float scattered=pattern3.w>.5?.54*.54:.54;
#else
        const float scattered=1.;
#endif
        float steps=float(uSamples);
        float localStep=width/steps;
        float phase=sat(-dot(d,axis.xyz));
        float narrow=1.-smoothstep(.032,.142,axis.w);
        float house=smoothstep(.08,.74,-axis.z);
        // Use a fixed optical depth per light, so the same cone seen head-on
        // does not become a solid disk. A long lens keeps a brighter core.
        float scatter=.52+1.18*sq(phase)+1.17*sq(sq(sq(phase)));
        for(int i=0;i<4;i++){
            if(i>=uSamples)break;
            float t=hit.x+(float(i)+.5)*localStep;
            // A central chord through a focused cone averages about 43%
            // of its peak. Sample at ±0.227 of the chord to match this
            // integral when the adaptive budget falls to one or two steps.
            if(uSamples==2)t+=(i==0?.023:-.023)*width;
            vec3 p=nearest+d*t;
            float h=max(0.,dot(p,axis.xyz));
            float radius=src.w+h*axis.w;
            vec3 radial=p-axis.xyz*h;
            float falloff=1./(1.+h*(.41/uSize.y)+radius*radius*.32);
            // A soft tail avoids an artificial glowing disc where the
            // finite integration volume ends in otherwise empty air.
            float tail=1.-smoothstep(.67,1.,h/flux.w);
            float shape=mix(scattered,transmission(p,h,mix(.38,1.,lens.z)),.59);
#ifdef FRAMING
            shape*=frameMask(p,radius,feather);
#endif
            float core;
            if(uSamples==1){
                // Share gobo, attenuation and haze work across the two taps.
                vec3 shift=d*(width*.227);
                float axial=dot(shift,axis.xyz);
                vec3 side=shift-axis.xyz*axial;
                core=.5*(shaftCore(radial-side,radius-axial*axis.w)+shaftCore(radial+side,radius+axial*axis.w));
            }else core=shaftCore(radial,radius);
            radiance+=core*shape*tail*falloff*localStep/max(.07,radius);
        }
        vec3 mid=nearest+d*(.5*(hit.x+hit.y))+src.xyz;
        float humidity=.38+.64*shaftDensity(mid,uTime,uSamples>=3);
        float concentration=mix(1.,mix(.6,1.32,narrow),house);
        float density=radiance/(1.+.18*radiance);
        value+=density*humidity*visible(src.xyz,mid)*scatter*concentration*uHaze*lens.y;
    }
    outColor=vec4(flux.rgb*value*uLightScale,0.);
}
