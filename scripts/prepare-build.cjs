'use strict';
// Rasterize the game's original favicon geometry at 256px. Pure Node; no build-time image dependency.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const out = path.join(__dirname, '..', 'build', 'icon.png');
const N=256, ss=2, W=N*ss;
const points=[[32,6],[56,20],[56,44],[32,58],[8,44],[8,20]];
const bridge=[[18,38],[28,22],[36,22],[46,38]];
const colors={bg:[9,13,20,255],inner:[19,28,41,255],cyan:[121,213,223,255],amber:[245,171,97,255],clear:[0,0,0,0]};
function segmentDistance(x,y,a,b) {
  const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy)));
  return Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy);
}
function inside(x,y,p) {
  let hit=false;
  for(let i=0,j=p.length-1;i<p.length;j=i++) {
    if ((p[i][1]>y)!==(p[j][1]>y) && x<(p[j][0]-p[i][0])*(y-p[i][1])/(p[j][1]-p[i][1])+p[i][0]) hit=!hit;
  } return hit;
}
function sample(x,y) {
  const rx=Math.max(0,10-x,x-54),ry=Math.max(0,10-y,y-54);
  if(Math.hypot(rx,ry)>10)return colors.clear;
  let c=inside(x,y,points)?colors.inner:colors.bg;
  for(let i=0;i<points.length;i++)if(segmentDistance(x,y,points[i],points[(i+1)%points.length])<1.5)c=colors.cyan;
  for(let i=1;i<bridge.length;i++)if(segmentDistance(x,y,bridge[i-1],bridge[i])<2)c=colors.amber;
  if(Math.hypot(x-32,y-34)<5)c=colors.cyan;
  return c;
}
const raw=Buffer.alloc(N*(1+N*4));
for(let y=0;y<N;y++)for(let x=0;x<N;x++){
  const sums=[0,0,0,0];
  for(let sy=0;sy<ss;sy++)for(let sx=0;sx<ss;sx++){
    const c=sample((x*ss+sx+.5)*64/W,(y*ss+sy+.5)*64/W);
    for(let i=0;i<4;i++)sums[i]+=c[i];
  }
  for(let i=0;i<4;i++)raw[y*(1+N*4)+1+x*4+i]=Math.round(sums[i]/(ss*ss));
}
function crc(buf){let c=0xffffffff;for(const b of buf){c^=b;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}
function chunk(type,data){const key=Buffer.from(type),len=Buffer.alloc(4),check=Buffer.alloc(4);len.writeUInt32BE(data.length);check.writeUInt32BE(crc(Buffer.concat([key,data])));return Buffer.concat([len,key,data,check]);}
const hdr=Buffer.alloc(13);hdr.writeUInt32BE(N,0);hdr.writeUInt32BE(N,4);hdr[8]=8;hdr[9]=6;
fs.mkdirSync(path.dirname(out),{recursive:true});
fs.writeFileSync(out,Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',hdr),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]));
if(!fs.existsSync(path.join(__dirname,'..','node_modules','steamworks.js','dist','win64','steam_api64.dll')))throw Error('Steamworks Windows redistributable missing: run npm install first.');
console.log('Prepared',out);
