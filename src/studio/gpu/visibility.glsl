uniform int uCasterCount;
uniform vec3 uCasters[12]; // Six centre / half-size pairs, in metres.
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
float blocked(vec3 originPoint, vec3 inv,vec3 center,vec3 halfExtent) {
    vec3 origin=originPoint-center;
    vec3 t=-origin*inv,r=abs(inv)*halfExtent;
    vec3 a=t-r,b=t+r;
    float entry=max(max(a.x,a.y),max(a.z,0.));
    float exitT=min(min(b.x,b.y),min(b.z,.998));
    return smoothstep(0.,.003,exitT-entry);
}
float visible(vec3 originPoint, vec3 end){
    // Light cannot leak through the deck into the lower pit. A ray that
    // passes over the apron before it drops below floor level is unobstructed.
    if(end.y>uSize.y+.001 && originPoint.y<uSize.y) {
        vec2 crossing=mix(originPoint.xz,end.xz,(uSize.y-originPoint.y)/(end.y-originPoint.y));
        if(all(greaterThan(crossing,vec2(0.))) && all(lessThan(crossing,uSize.xz)))return 0.;
    }
    if(uCasterCount==0)return 1.;
    float occlusion=0.;
    vec3 delta=end-originPoint;
    vec3 inv=mix(vec3(-1.),vec3(1.),greaterThanEqual(delta,vec3(0.)))/max(abs(delta),vec3(1e-6));
    for(int i=0;i<6;i++){
        if(i>=uCasterCount)break;
        occlusion+=blocked(originPoint,inv,uCasters[2*i],uCasters[2*i+1]);
    }
    return 1.-.94*sat(occlusion);
}
