in vec2 uv;
flat in vec4 src, axial, lateral, transverse, atlas;
uniform sampler2D uDepth,uCells,uGeometry;
uniform float uHaze,uLightScale,uTime,uGain;
out vec4 outColor;

// Intersect the eye ray with six half-spaces. Clip the integration interval
// to the nearest opaque surface already rasterized in the depth buffer.
bool clipPlane(float origin,float speed,inout vec2 hit){
    if(abs(speed)<.000001)return origin>=0.;
    float t=-origin/speed;
    if(speed>0.)hit.x=max(hit.x,t); else hit.y=min(hit.y,t);
    return hit.y>hit.x;
}
vec3 localPoint(vec3 p){
    return vec3(dot(p,lateral.xyz),dot(p,transverse.xyz),dot(p,axial.xyz));
}
vec3 cells(float u,float diffusion,bool hybrid) {
    vec2 size=vec2(textureSize(uCells,0));
    float texel=sat(.5+.5*u)*(atlas.z-1.);
    vec2 p=(atlas.xy+.5+vec2(texel,0.))/size;
    vec3 rgb=textureLod(uCells,p,0.).rgb;
    // Distinct reflections in neighboring lenses merge farther out in haze.
    float groove=hybrid?1.:mix(.62+.38*sq(cos(texel*3.14159)),1.,diffusion);
    return rgb*rgb*groove;
}
void main(){
    vec3 v=viewVector(uv);
    vec3 d=localPoint(v),p=localPoint(uEye-src.xyz);
    vec2 hit=vec2(0.,uPlanes.y);
    if(!clipPlane(p.z,d.z,hit)||!clipPlane(axial.w-p.z,-d.z,hit)) discard;
    vec2 spread=vec2(lateral.w,abs(atlas.w));
    vec2 extent=vec2(src.w,transverse.w)+spread*p.z;
    vec2 slope=spread*d.z;
    if(!clipPlane(extent.x-p.x,slope.x-d.x,hit)||!clipPlane(extent.x+p.x,slope.x+d.x,hit)) discard;
    if(!clipPlane(extent.y-p.y,slope.y-d.y,hit)||!clipPlane(extent.y+p.y,slope.y+d.y,hit)) discard;
    vec4 geo=textureLod(uGeometry,uv,0.);
    float farHit=receiverDepth(uv,v,viewDepth(textureLod(uDepth,uv,0.).r),geo);
    hit.y=min(hit.y,farHit);
    if(hit.y<=hit.x)discard;
    bool hybrid=atlas.w<0.;
    vec3 light=vec3(0.);
    float t=.5*(hit.x+hit.y);
    vec3 local=p+d*t;
    vec3 world=uEye+v*t;
    float z=max(0.,local.z);
    vec2 radius=vec2(src.w,transverse.w)+z*spread;
    vec2 q=local.xy/radius;
    float coverage=1.-smoothstep(.78,1.,abs(q.x));
    float focus=1.-smoothstep(.1,1.,abs(q.y));
    vec3 line=normalize(cross(transverse.xyz,axial.xyz));
    vec3 emitter=src.xyz+line*(clamp(q.x,-1.,1.)*src.w);
    float clear=visible(emitter,world);
    if(uHaze>.001){
        float width=(hit.y-hit.x)*length(v);
        float density=width/(radius.y+.26*width);
        float tail=1.-smoothstep(.66,1.,z/axial.w);
        float loss=1./(1.+.39*z/uSize.y+radius.y*radius.y*.32);
        float mist=.45+.57*shaftDensity(world,uTime,false);
        vec3 beam=cells(q.x,smoothstep(.2,.84,z/axial.w),hybrid);
        float intensity=hybrid?.76:1.14;
        light+=beam*intensity*clear*mist*coverage*focus*loss*tail*density*uHaze;
    }
    if(hybrid){
        // Short, broad fill from the diffuser, in addition to the light
        // reflected by the room. Its face stays visible when haze is off.
        float face=1.-smoothstep(.0,.82,z);
        light+=cells(q.x,1.,true)*face*focus*coverage*1.42;
    }
    if(abs(hit.y-farHit)<.002){
        vec3 surface=p+d*farHit;
        vec2 scale=vec2(src.w,transverse.w)+surface.z*spread;
        vec2 s=surface.xy/scale;
        int kind=int(geo.a*255.+.5);
        float gain=kind==5?.2:kind>=8?.025:1.;
        float mask=(1.-smoothstep(.7,1.,abs(s.x)))*(1.-smoothstep(.56,1.,abs(s.y)));
        float spreadLoss=1./(1.+.12*surface.z+.25*sq(scale.y));
        vec3 color=cells(s.x,1.,hybrid);
        light+=finishAt(uv,kind)*color*(hybrid?2.7:1.65)*mask*gain*spreadLoss*visible(emitter,uEye+v*farHit);
    }
    outColor=vec4(light*uGain*uLightScale,0.);
}
