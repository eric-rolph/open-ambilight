layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 color;
layout(location=3) in float material;
out vec3 pos,norm,tint;
flat out float kind;
void main() {
    pos=position;
    norm=normal;
    tint=color;
    kind=material;
    gl_Position=uVP*vec4(position,1.);
}
