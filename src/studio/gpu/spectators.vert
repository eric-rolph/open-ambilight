layout(location=0) in vec3 shape;
layout(location=1) in vec3 direction;
layout(location=2) in vec3 place;
layout(location=3) in vec3 seed;
uniform float uStanding;
out vec3 pos,norm,tint;
flat out float kind;
void main() {
    vec3 base = vec3(uSize.x*.5,uSize.y,0.)+place;
    // Omit the camera occupant. Do not remove people in the next row.
    vec3 delta = base-uEye;
    if (dot(delta.xz,delta.xz)<.084 || dot(delta,uForward)<-2.) {
        gl_Position=vec4(2.,2.,2.,1.);
        return;
    }
    float head = smoothstep(.6,.66,shape.y);
    float facing = atan(-place.x,uSize.z*.42-place.z)+.44*(seed.y-.5)+head*(seed.x-.5)*.5;
    float c=cos(facing),s=sin(facing);
    mat2 rotate=mat2(c,-s,s,c);
    float width=.87+.24*seed.z;
    float stature=.86+.24*seed.x+.052*seed.y;
    vec2 local=shape.xz*width+vec2((seed.y-.5)*.092*shape.y,(seed.z-.32)*.11*shape.y);
    pos=base;
    pos.xz+=rotate*local;
    pos.y-=.43+.45*uStanding+shape.y*stature;
    if(shape.y==0.)pos.y+=.93*uStanding;
    norm.xz=rotate*direction.xz;
    norm.y=direction.y*2.;
    norm=normalize(norm);
    vec3 coat=mix(vec3(.095,.084,.129),vec3(.19,.27,.36),seed.y);
    coat=mix(coat,vec3(.45,.25,.23),max(0.,seed.z-.8)*4.);
    vec3 hair=mix(vec3(.059,.061,.087),vec3(.37,.295,.24),seed.z*seed.z);
    tint=mix(coat,hair,head);
    kind=5.;
    gl_Position=uVP*vec4(pos,1.);
}
