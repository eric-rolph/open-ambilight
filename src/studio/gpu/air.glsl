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

float airDensity(vec3 a,int k,float sec,float phase) {
    vec3 scroll=vec3(-.17,.041,.042)*sec;
    vec3 q=a*vec3(5.4,1.9,2.8)+scroll+phase;
    q.y+=.8*field(q.xzy*.64+vec3(0.,sec*.12,0.));
    float n=eddy(q);
    float mist=smoothstep(.32,.72,n);
    return k==0?(.048+2.17*mist*mist):(.28+.95*mist);
}
