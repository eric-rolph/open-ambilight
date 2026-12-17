// Six faces of each cabinet. The shader also runs flat for the actual feed.
out vec2 vUV;
out vec2 tileCoord;
flat out float tileLevel;
flat out int face;
layout(location=0) in vec4 centre;
layout(location=1) in vec4 axes;
uniform bool usePlot;
uniform vec4 plotCrop;
uniform vec4 wallSize; // columns, rows, unit side and thickness
uniform float tileHeight;
uniform vec2 origin; // top y, front z
void main() {
    int id = gl_VertexID % 6;
    vec2 q = vec2(id==1 || id==2 || id==4, id==2 || id==4 || id==5);
    face = gl_VertexID / 6;
    int n = int(wallSize.x);
    vec2 start = vec2(gl_InstanceID % n, gl_InstanceID / n);
    vec3 p = vec3(q,0.);
    if(face==1) p.z=1.;
    if(face==2 || face==3) p=vec3(float(face-2),q.y,q.x);
    if(face==4 || face==5) p=vec3(q.x,float(face-4),q.y);
    if(usePlot){
        vec2 point=centre.xy+mat2(axes.xy,axes.zw)*(p.xy-.5);
        tileLevel=centre.w;
        tileCoord=p.xy;
        vUV=vec2(.5)+(point-plotCrop.xy)*plotCrop.zw;
        // A virtual face just in front of the rendered individual emitters.
        float z=centre.z*uSize.z-max(.005,.0005*uSize.z)+p.z*wallSize.w;
        gl_Position=uVP*vec4(point*uSize.xy,z,1.);
        return;
    }
    tileLevel=1.;
    vUV = (start+p.xy)/wallSize.xy;
    tileCoord=p.xy;
    vec2 point = (start+p.xy)*vec2(wallSize.z,tileHeight);
    gl_Position = uVP * vec4(0.5*(uSize.x-wallSize.x*wallSize.z)+point.x,
        origin.x+point.y, origin.y+p.z*wallSize.w, 1.);
}
