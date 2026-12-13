// A batten contributes one rectangular frustum. Its 20 light cells share
// the same beam angle and remain individually addressable along the edge.
layout(location=0) in vec4 source;     // world centre and half length
layout(location=1) in vec4 direction;  // unit ray and throw
layout(location=2) in vec4 edge;       // unit edge xy, aperture, horizontal slope
layout(location=3) in vec4 strip;      // texture run xy, cell count, signed vertical slope
flat out vec4 src, axial, lateral, transverse, atlas;
out vec2 uv;

void main(){
    src=source;
    atlas=strip;
    vec3 along=vec3(edge.xy,0.);
    vec3 axis=direction.xyz;
    // If the movement momentarily points along the batten, avoid a singular basis.
    if(abs(dot(along,axis))>.9998)axis=normalize(axis+vec3(0.,0.,-.035));
    vec3 perp=cross(axis,along);
    float lengthAcross=length(perp);
    perp/=lengthAcross;
    // Dual vectors recover local coordinates even when the beam is skewed.
    axial=vec4(cross(along,perp)/lengthAcross,direction.w);
    lateral=vec4(cross(perp,axis)/lengthAcross,edge.w);
    transverse=vec4(perp,edge.z);
    vec4 a=uVP*vec4(source.xyz,1.);
    vec4 b=uVP*vec4(source.xyz+axis*direction.w,1.);
    vec2 extent=(b.xy/max(.01,b.w)-a.xy/max(.01,a.w))*uResolution;
    vec2 dir=dot(extent,extent)>.001?normalize(extent):vec2(1.,0.);
    mat2 basis=mat2(dir,vec2(-dir.y,dir.x));
    vec2 lo=vec2(1e8),hi=vec2(-1e8);
    bool behind=false;
    vec4 line=uVP*vec4(along,0.),normal=uVP*vec4(perp,0.);
    for(int i=0;i<8;i++){
        float z=i<4?0.:direction.w;
        vec4 p=i<4?a:b;
        p+=line*((i&1)==0?-1.:1.)*(source.w+z*edge.w);
        p+=normal*((i&2)==0?-1.:1.)*(edge.z+z*abs(strip.w));
        behind=behind||p.w<=.001;
        vec2 screen=(p.xy/max(.001,p.w)*uResolution)*basis;
        lo=min(lo,screen);hi=max(hi,screen);
    }
    vec2 corner=vec2(float(gl_VertexID&1),float(gl_VertexID>>1));
    vec2 ndc=behind?corner*2.-1.:basis*mix(lo-3.,hi+3.,corner)/uResolution;
    uv=.5+.5*ndc;
    gl_Position=vec4(ndc,0.,1.);
}
