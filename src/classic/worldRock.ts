import * as T from 'three';

// The rock material keeps its layered sandstone albedo and rough normals.
// Project uplights at existing vertices, then interpolate across the facets.
// The shared uniform bank avoids a draw or a new scene light per uplighter.
const limit = 32;
const sources = `
varying vec3 rockLight;
uniform int rockCount;
uniform vec4 lampOrigin[${limit}];
uniform vec4 lampDir[${limit}];
uniform vec3 lampTone[${limit}];
`;
const light = `
  vec3 pRock=(modelMatrix*vec4(transformed,1.)).xyz;
  vec3 nRock=normalize(mat3(modelMatrix)*normal);
  rockLight=vec3(.0);
  for(int i=0;i<${limit};i++){
    if(i>=rockCount)break;
    vec3 delta=pRock-lampOrigin[i].xyz;
    vec3 axis=lampDir[i].xyz;
    float t=dot(delta,axis);
    if(t<=.0||t>lampOrigin[i].w)continue;
    float width=.22+t*lampDir[i].w;
    float edge=max(0.,1.-max(0.,dot(delta,delta)-t*t)/(width*width));
    float k=edge*edge*(.19+.81*abs(dot(nRock,axis)))/(1.+.039*t*t);
    rockLight+=lampTone[i]*k;
  }
`;

export class RockWash {
  private readonly bank = {
    rockCount: { value: 0 },
    lampOrigin: { value: new Float32Array(limit * 4) },
    lampDir: { value: new Float32Array(limit * 4) },
    lampTone: { value: new Float32Array(limit * 3) },
  };
  bind(group: T.Group) {
    for (const item of group.children) {
      if (!(item instanceof T.Mesh) || !(item.material instanceof T.MeshLambertMaterial)) continue;
      item.material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, this.bank);
        shader.vertexShader =
          sources +
          shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n' + light);
        shader.fragmentShader =
          'varying vec3 rockLight;\n' +
          shader.fragmentShader.replace(
            '#include <emissivemap_fragment>',
            `
          #include <emissivemap_fragment>
          totalEmissiveRadiance+=rockLight*(.42+min(vec3(.49),diffuseColor.rgb*3.));
        `,
          );
      };
    }
  }
  begin() {
    this.bank.rockCount.value = 0;
  }
  illuminate(source: T.Vector3, dir: T.Vector3, length: number, spread: number, tint: T.Color) {
    const { rockCount, lampOrigin, lampDir, lampTone } = this.bank;
    if (rockCount.value >= limit || dir.y <= -0.01) return;
    const i = rockCount.value++;
    source.toArray(lampOrigin.value, i * 4);
    lampOrigin.value[i * 4 + 3] = length;
    dir.toArray(lampDir.value, i * 4);
    lampDir.value[i * 4 + 3] = spread;
    tint.toArray(lampTone.value, i * 3);
  }
}
