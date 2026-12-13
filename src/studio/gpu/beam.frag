in vec2 uv;
flat in vec4 src,axis,flux,pattern;
flat in vec2 lens;
uniform sampler2D uDepth,uGeometry;
uniform float uLightScale,uHaze,uTime;
uniform int uSamples;
uniform bool uScenic;
out vec4 outColor;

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
float transmission(vec3 point,float depth,float softness){
    if(pattern.w<.5)return 1.;
    vec2 spot=vec2(dot(point,pattern.xyz),dot(point,cross(axis.xyz,pattern.xyz)))/(src.w+depth*axis.w);
    float r=length(spot);
    float l;
    if(pattern.w<1.5) l=sin(17.*r);
    else if(pattern.w<2.5) l=cos(22.*spot.x);
    else if(pattern.w<3.5) l=.21-length(fract(spot*2.65+.5)-.5);
    else {
        float sector=pattern.w<4.5? .78539816 : 1.256637;
        float angle=mod(atan(spot.y,spot.x+.000001)+.5*sector,sector)-.5*sector;
        vec2 p=vec2(r*cos(angle)-.53,r*sin(angle));
        p.y*=pattern.w<4.5 ? 3.1:1.1;
        l=max(.345-length(p),.10-r);
    }
    float edge=pattern.w<2.5?.10:.023;
    float mask=smoothstep(-edge-softness*.27,edge+softness*.27,l);
    return mix(.055+.945*mask,.54,softness*.78);
}

float blocked(vec3 end,vec3 center,vec3 halfExtent) {
    vec3 origin=src.xyz-center;
    vec3 inv=1./(end-src.xyz+vec3(.000001));
    vec3 t=-origin*inv,r=abs(inv)*halfExtent;
    vec3 a=t-r,b=t+r;
    float entry=max(max(a.x,a.y),max(a.z,0.));
    float exitT=min(min(b.x,b.y),min(b.z,.998));
    return smoothstep(0.,.003,exitT-entry);
}
float visible(vec3 end){
    if(!uScenic)return 1.;
    // Trace shadow segments against the riser and both flown PA cabinets.
    float occlusion=blocked(end,vec3(.5,.9175,.4815)*uSize,vec3(.12,.0825,.0585)*uSize);
    vec3 pa=vec3(.018,.125,.029)*uSize;
    occlusion+=blocked(end,vec3(.093,.31,.14)*uSize,pa);
    occlusion+=blocked(end,vec3(.907,.31,.14)*uSize,pa);
    return 1.-.94*sat(occlusion);
}
void main(){
    vec3 view=viewVector(uv);
    float mag=length(view);
    vec3 d=view/mag;
    float farHit=viewDepth(texture(uDepth,uv).r)*mag;
    vec3 v=uEye-src.xyz;
    float offset=-dot(v,d);
    vec3 nearest=v+d*offset;
    vec2 hit;
    if(!segment(nearest,d,offset,farHit,hit))discard;
    float width=hit.y-hit.x;
    float value=0.;
    float nearSurface=farHit-offset;
    vec3 samplePoint=nearest+d*nearSurface;
    float z=dot(samplePoint,axis.xyz);
    if(abs(nearSurface-hit.y)<.003 && z>.04 && z<=flux.w){
        vec4 geo=texture(uGeometry,uv);
        int type=int(geo.a*255.+.5);
        float r=src.w+z*axis.w;
        float norm2=dot(samplePoint-axis.xyz*z,samplePoint-axis.xyz*z)/(r*r);
        vec3 n=normalize(geo.xyz*2.-1.);
        float ndl=max(0.,-dot(n,axis.xyz));
        float spread=1./(1.+sq(z*.86/uSize.y)*.87+.15*r*r);
        float disk=(1.-smoothstep(.66-.5*lens.x,1.,norm2))*(1.-.33*norm2);
        float spec=pow(sat(dot(reflect(axis.xyz,n),-d)),type==1?22.:8.);
        float bounce=mix(.18,1.,ndl)+spec*(type==1?1.4:.28);
        float gain=type==1?.64:type==2?1.18:type==5?.07:type>=8?.02:.34;
        value=lens.y*4.3*gain*spread*disk*bounce*transmission(samplePoint,z,lens.x)*visible(src.xyz+samplePoint);
    }
    if(uHaze>.001) {
        // Integrate scattered radiance over the actual path length inside
        // this cone. Do not step through empty space or through the deck.
        float radiance=0.;
        float steps=float(uSamples);
        float localStep=width/steps;
        float phase=sat(-dot(d,axis.xyz));
        for(int i=0;i<4;i++){
            if(i>=uSamples)break;
            vec3 p=nearest+d*(hit.x+(float(i)+.5)*localStep);
            float h=max(0.,dot(p,axis.xyz));
            float radius=src.w+h*axis.w;
            vec3 radial=p-axis.xyz*h;
            float profile=sat(1.-dot(radial,radial)/(radius*radius));
            float falloff=1./(1.+h*(.55/uSize.y)+radius*radius*.29);
            float shape=mix(1.,transmission(p,h,.38),.59);
            radiance+=profile*(.18+.82*profile*profile)*shape*falloff*localStep/max(.07,radius);
        }
        vec3 mid=nearest+d*(.5*(hit.x+hit.y))+src.xyz;
        vec2 cloud=vec2(mid.x+.48*mid.z,mid.y+.25*mid.x)*1.22;
        vec2 wind=vec2(.24,-.052)*uTime;
        float drift=noise2(.58*cloud+wind);
        float humidity=.52+.68*drift;
        humidity+=.24*noise2(cloud*3.7+wind*3.55+drift*1.8);
        if(uSamples>=3)humidity+=.11*(noise2(cloud*11.1+wind*11.+drift*3.5)-.5);
        value+=min(4.,radiance)*humidity*visible(mid)*(.54+2.0*phase*phase*phase)*uHaze*lens.y;
    }
    outColor=vec4(flux.rgb*value*uLightScale,0.);
}
