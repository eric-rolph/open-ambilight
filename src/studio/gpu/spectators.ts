import type { Venue } from '../model';
import { bowlPoint, endSeat, seatU, seatValid } from '../redBowl';
import { Pass } from './gl';
import type { Camera } from './camera';
import venueFragment from './venue.frag?raw';
import audienceVertex from './spectators.vert?raw';

// A small shared silhouette with a turned head and curved shoulders. The second
// attribute stream is a placement per occupant. No per-person frame allocations.
export function houseInstances() {
  let seed=93821;
  const rnd=()=> (seed=seed*16807%2147483647)/2147483647;
  const data:number[]=[];
  for (let r=1; r<=70; r++) {
    const n=endSeat(r);
    for (let i=1; i<=n; i++) {
      if (!seatValid(r,i)) continue;
      const {x,rise,z}=bowlPoint(r,seatU(r,i));
      data.push(x,-rise,z,rnd(),rnd(),rnd());
    }
  }
  return new Float32Array(data);
}

export class Spectators {
  private readonly draw: Pass;
  private readonly mesh: WebGLVertexArrayObject;
  private readonly shapes: WebGLBuffer;
  private readonly seats: WebGLBuffer;
  private readonly elements: WebGLBuffer;
  private readonly count:number;
  private readonly people:number;
  constructor(private gl:WebGL2RenderingContext) {
    this.draw=new Pass(gl,'House audience',audienceVertex,venueFragment);
    this.mesh=gl.createVertexArray()!;
    gl.bindVertexArray(this.mesh);
    // Radius on the shoulder and chest axes, height above the bench, normal Y.
    const rings=[
      [.16,.12,0,0],[.21,.13,.43,0],[.195,.117,.539,-.35],[.08,.085,.59,-.89],
      [.067,.07,.634,0],[.096,.11,.69,.2],[.098,.116,.795,-.13],[.071,.093,.87,-.7],[.001,.001,.89,-1],
    ];
    const vertices:number[]=[], indices:number[]=[];
    const sides=7;
    rings.forEach(([a,b,h,ny],level)=>{
      for (let i=0;i<sides;i++) {
        const t=2*Math.PI*i/sides, x=Math.cos(t), z=Math.sin(t);
        vertices.push(x*a,h,z*b,x,ny,z);
        const u=level*sides+i, v=level*sides+(i+1)%sides;
        if (level>0) indices.push(u-sides,u,v,v,v-sides,u-sides);
      }
    });
    const stream=(values:Float32Array,slot:number,divisor:number)=>{
      const buffer=gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.bufferData(gl.ARRAY_BUFFER,values,gl.STATIC_DRAW);
      for(let i=0;i<2;i++){
        gl.enableVertexAttribArray(slot+i);
        gl.vertexAttribPointer(slot+i,3,gl.FLOAT,false,24,12*i);
        gl.vertexAttribDivisor(slot+i,divisor);
      }
      return buffer;
    };
    this.shapes=stream(new Float32Array(vertices),0,0);
    const people=houseInstances();
    this.seats=stream(people,2,1);
    this.people=people.length/6;
    this.elements=gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,this.elements);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(indices),gl.STATIC_DRAW);
    this.count=indices.length;
    gl.bindVertexArray(null);
  }
  render(camera:Camera,v:Venue,width:number,height:number,noise:WebGLTexture,standing:boolean) {
    const gl=this.gl;
    this.draw.use().camera(camera,v,width,height);
    this.draw.float('uStanding',standing?1:0);
    this.draw.texture('uNoise',6,noise);
    gl.bindVertexArray(this.mesh);
    gl.drawElementsInstanced(gl.TRIANGLES,this.count,gl.UNSIGNED_SHORT,0,this.people);
    gl.bindVertexArray(null);
  }
  destroy() {
    this.draw.destroy();
    this.gl.deleteVertexArray(this.mesh);
    for(const b of [this.seats,this.shapes,this.elements]) this.gl.deleteBuffer(b);
  }
}
