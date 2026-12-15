// Interpolate adjacent slices of a tileable 128x128 field. Offset each
// octave in another direction to keep the rising curls three-dimensional.
float field(vec3 p) {
    vec3 f=fract(p);
    vec3 u=f*f*(3.-2.*f);
    vec3 cell=floor(p);
    vec2 q=cell.xy+u.xy+cell.z*vec2(37.,23.)+.5;
    return mix(noise2(q),noise2(q+vec2(37.,23.)),u.z);
}

// One moving air mass for spotlights, sheets and scans. The fine detail
// adds texture at close range without changing the average shaft intensity.
float shaftDensity(vec3 world,float seconds,bool detail) {
    vec3 p=world*vec3(.43,.78,.39)+seconds*vec3(.27,.055,-.11);
    float wind=field(p*.54);
    p.y+=.68*wind;
    float body=field(p);
    float swirl=detail?field(p.yzx*2.45+1.7*body):.5;
    float fine=detail?field(p.zxy*5.8+swirl):.5;
    return .26+1.28*smoothstep(.19,.81,.44*body+.28*swirl+.12*fine+.16*wind);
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
