uniform bool uScenic;
float blocked(vec3 originPoint, vec3 end,vec3 center,vec3 halfExtent) {
    vec3 origin=originPoint-center;
    vec3 inv=1./(end-originPoint+vec3(.000001));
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
    if(!uScenic)return 1.;
    // Trace shadow segments against the riser and both flown PA cabinets.
    float occlusion=blocked(originPoint,end,vec3(.5,.9175,.4815)*uSize,vec3(.12,.0825,.0585)*uSize);
    vec3 pa=vec3(.018,.125,.029)*uSize;
    occlusion+=blocked(originPoint,end,vec3(.093,.31,.14)*uSize,pa);
    occlusion+=blocked(originPoint,end,vec3(.907,.31,.14)*uSize,pa);
    return 1.-.94*sat(occlusion);
}
