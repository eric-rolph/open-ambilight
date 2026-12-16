// Rasterize only the projected support of each cone. Four vertices per lamp.
layout(location=0) in vec4 source; // world origin, aperture
layout(location=1) in vec4 direction; // unit axis, tan(half angle)
layout(location=2) in vec4 power; // linear RGB, range in metres
layout(location=3) in vec4 tangent; // gobo orientation, texture index
layout(location=4) in vec3 optics; // lens defocus, normalized fixture gain, frost
#ifdef PHOTOMETRY
layout(location=5) in vec3 photometricProfile;
flat out vec3 profileFit;
#endif
#ifdef FRAMING
layout(location=5) in mat4 shutterPlanes;
flat out mat4 blades;
#endif
#ifdef STACKED
#ifdef FRAMING
layout(location=9) in vec4 wheel2;
layout(location=10) in vec4 wheel3;
#else
layout(location=5) in vec4 wheel2;
layout(location=6) in vec4 wheel3;
#endif
flat out vec4 pattern2,pattern3;
#endif
flat out vec4 src,axis,flux,pattern;
flat out vec3 lens;
out vec2 uv;
void main() {
#ifdef PHOTOMETRY
    profileFit=photometricProfile;
#endif
#ifdef FRAMING
    // Precompute all four horizon equations in world space once per corner.
    // A homogeneous point then yields four signed distances in one multiply.
    float feather=.008+.13*optics.x+.21*optics.z;
    mat4 local=transpose(shutterPlanes);
    vec4 extent=local[3]+feather;
    vec3 slope=direction.xyz*direction.w;
    blades=mat4(extent*slope.x-local[0],extent*slope.y-local[1],
                extent*slope.z-local[2],extent*source.w);
#endif
#ifdef STACKED
    pattern2=wheel2;
    pattern3=wheel3;
#endif
    src=source;axis=direction;flux=power;pattern=tangent;lens=optics;
    vec4 start=uVP*vec4(source.xyz,1.);
    vec4 end=uVP*vec4(source.xyz+direction.xyz*power.w,1.);
    float r0=source.w;
    float r1=r0+direction.w*power.w;
    vec2 a=start.xy/start.w*uResolution*.5;
    vec2 b=end.xy/max(.01,end.w)*uResolution*.5;
    vec2 side=length(b-a)>.01?normalize(b-a):vec2(1.,0.);
    vec2 crossAxis=vec2(-side.y,side.x);
    // Bound the off-axis perspective ellipse by its bounding sphere.
    // Combine the radial and depth components as orthogonal offsets.
    // The projection centre is displaced by 1.6% for the audience framing.
    vec2 centre=vec2(0.,.016*uResolution.y);
    float width0=2.+length(vec3(a-centre,uFocal))*r0/max(start.w-r0,.01);
    float width1=2.+length(vec3(b-centre,uFocal))*r1/max(end.w-r1,.01);
    float span=length(b-a);
    float startSide=min(-width0,span-width1);
    float endSide=max(width0,span+width1);
    vec2 corner=vec2(float(gl_VertexID&1),float(gl_VertexID>>1));
    float x=mix(startSide,endSide,corner.x);
    // Tangents to two enclosing circles bound their convex hull.
    float y=max(width0,width1);
    if(span>abs(width1-width0)*1.08){
        float slope=(width1-width0)/span;
        y=(width0+slope*x)*inversesqrt(1.-slope*slope);
    }
    vec2 ndc=(a+side*x+crossAxis*y*(2.*corner.y-1.))*2./uResolution;
    if(end.w<=r1 || start.w<=r0)ndc=corner*2.-1.;
    uv=.5+.5*ndc;
    gl_Position=vec4(ndc,0.,1.);
}
