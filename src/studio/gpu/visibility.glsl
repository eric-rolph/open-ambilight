uniform int uCasterCount;
uniform vec3 uCasters[12]; // Six centre / half-size pairs, in metres.
uniform int uOrientedCount;
uniform vec4 uOriented[24]; // Centre + tread count, then three axes + half-sizes.
uniform sampler2D uSurface;

// Only the reflected component inherits the surface finish. Scattering in
// front of dark scenery retains the colour of the light travelling through it.
vec3 finishAt(vec2 coord, int kind){
    vec3 tint=textureLod(uSurface,coord,0.).rgb;
    if(kind==1)return vec3(.38+.33*dot(tint,vec3(.24,.60,.16))/.15);
    if(kind==2)return .53+tint*.76;
    if(kind==3 || kind==4)return mix(vec3(.105),vec3(1.),sqrt(tint));
    if(kind==6)return .24*sqrt(tint);
    if(kind==5)return vec3(.22);
    return vec3(1.);
}

// The light buffer and depth buffer usually have different texel centres.
// At grazing angles, applying nearest depth to a different ray moves the
// floor several centimetres, alternating lit and self-shadowed scanlines.
// Intersect the known deck exactly. For planar set faces, reproject depth
// from its native texel along the face normal to the continuous light ray.
float receiverDepth(vec2 coord,vec3 view,float depth,vec4 geo){
    int kind=int(geo.a*255.+.5);
    if(kind==1 && abs(view.y)>.0001)return (uSize.y-uEye.y)/view.y;
    if(kind==3 || kind==6){
        vec3 normal=geo.xyz*2.-1.;
        float facing=dot(normal,view);
        if(abs(facing)>.05){
            vec2 center=(floor(coord*uResolution)+.5)/uResolution;
            return depth*dot(normal,viewVector(center))/facing;
        }
    }
    return depth;
}
vec3 inverseRay(vec3 delta){
    return mix(vec3(-1.),vec3(1.),greaterThanEqual(delta,vec3(0.)))/max(abs(delta),vec3(1e-6));
}
vec2 clipSolid(vec3 origin,vec3 inv,vec3 halfExtent) {
    vec3 p=(-halfExtent-origin)*inv,q=(halfExtent-origin)*inv;
    vec3 a=min(p,q),b=max(p,q);
    float entry=max(max(a.x,a.y),max(a.z,0.));
    float exitT=min(min(b.x,b.y),min(b.z,.998));
    return vec2(entry,exitT);
}
float shadowWeight(vec2 clip,vec3 halfExtent,float inverseLength){
    // A feather proportional only to throw length would turn thin walls
    // translucent. Keep the usual softness for broad solids and cap it at
    // half the wall thickness, expressed in the same ray fraction as clip.
    float thickness=min(min(halfExtent.x,halfExtent.y),halfExtent.z);
    return smoothstep(0.,min(.003,thickness*inverseLength),clip.y-clip.x);
}
// Inside the clipped stair box, use tread units (depth, elevation).
// Each tread has a flat top at floor(depth)+1. The maximum penetration
// lies at a segment end or on the high side of a crossed riser. At the
// risers that difference is linear, so only the first and last matter.
float stairMask(vec2 a,vec2 b,float count){
    a=clamp(a,0.,count);
    b=clamp(b,0.,count);
    vec2 z=vec2(a.x,b.x),y=vec2(a.y,b.y);
    vec2 penetration=min(floor(z)+1.,count)-y;
    float first=floor(min(z.x,z.y))+1.;
    float last=min(floor(max(z.x,z.y)),count-1.);
    if(first<=last){
        vec2 riser=vec2(first,last);
        vec2 level=a.y+(b.y-a.y)*((riser-a.x)/(b.x-a.x));
        penetration=max(penetration,riser+1.-level);
    }
    return smoothstep(0.,.002,max(penetration.x,penetration.y));
}
float orientedBlock(int i,vec3 originPoint,vec3 delta,float inverseLength){
    vec4 c=uOriented[i],x=uOriented[i+1],y=uOriented[i+2],z=uOriented[i+3];
    vec3 size=vec3(x.w,y.w,z.w);
    mat3 axes=mat3(x.xyz,y.xyz,z.xyz);
    vec3 start=(originPoint-c.xyz)*axes,ray=delta*axes;
    vec2 clip=clipSolid(start,inverseRay(ray),size);
    if(clip.y<=clip.x)return 0.;
    float shadow=shadowWeight(clip,size,inverseLength);
    if(c.w>0.){
        vec2 scale=(.5*c.w)/size.zy;
        vec2 a=(start.zy+clip.x*ray.zy+size.zy)*scale;
        vec2 b=(start.zy+clip.y*ray.zy+size.zy)*scale;
        shadow*=stairMask(a,b,c.w);
    }
    return shadow;
}
float visible(vec3 originPoint, vec3 end){
    // Light cannot leak through the deck into the lower pit. A ray that
    // passes over the apron before it drops below floor level is unobstructed.
    if(end.y>uSize.y+.001 && originPoint.y<uSize.y) {
        vec2 crossing=mix(originPoint.xz,end.xz,(uSize.y-originPoint.y)/(end.y-originPoint.y));
        if(all(greaterThan(crossing,vec2(0.))) && all(lessThan(crossing,uSize.xz)))return 0.;
    }
    if(uCasterCount==0 && uOrientedCount==0)return 1.;
    float occlusion=0.;
    vec3 delta=end-originPoint;
    float inverseLength=inversesqrt(max(dot(delta,delta),1e-12));
    vec3 inv=inverseRay(delta);
    for(int i=0;i<6;i++){
        if(i>=uCasterCount)break;
        vec2 clip=clipSolid(originPoint-uCasters[2*i],inv,uCasters[2*i+1]);
        occlusion+=shadowWeight(clip,uCasters[2*i+1],inverseLength);
    }
    for(int i=0;i<6;i++){
        if(i>=uOrientedCount || occlusion>=1.)break;
        occlusion+=orientedBlock(4*i,originPoint,delta,inverseLength);
    }
    return 1.-.94*sat(occlusion);
}
