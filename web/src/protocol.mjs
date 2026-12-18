// Packet framing independently implemented from the measured AA BB stream.
export class JpegStream {
  constructor(onFrame,onDrop=()=>{},onFlags=()=>{}) {this.onFrame=onFrame;this.onDrop=onDrop;this.onFlags=onFlags;this.pending=new Uint8Array();this.frame=new Uint8Array(4*1024*1024);this.id=null;this.flags=0;this.ring=[];this.lastTag=null;this.ringResets=0;this.resetFrame();}
  resetFrame(){this.size=0;this.cursor=2;this.entropy=false;this.tail=0;}
  feed(chunk){
    const all=new Uint8Array(this.pending.length+chunk.length);all.set(this.pending);all.set(chunk,this.pending.length);
    let p=0;
    while(p+5<=all.length){
      if(all[p]!==170||all[p+1]!==187){p++;continue;}
      const n=all[p+3]+all[p+4]*256+5;
      if(n<12||n>65540){p+=2;continue;}
      if(p+n>all.length)break;
      if(all[p+2]===7||all[p+2]===10){
        const id=all[p+5],flags=all[p+7],tag=(all[p+8]|all[p+9]<<8|all[p+10]<<16|all[p+11]<<24)>>>0;
        if(flags!==this.flags){this.flags=flags;this.onFlags(flags);}
        if(this.ring.length<4&&!this.ring.includes(tag))this.ring.push(tag);
        else if(this.ring.length===4&&this.lastTag!==null){
          const prevIdx=this.ring.indexOf(this.lastTag);
          if(prevIdx>=0&&this.ring.includes(tag)&&tag!==this.ring[(prevIdx+1)&3])this.ringResets++;
        }
        this.lastTag=tag;
        if(this.id!==null&&id!==this.id){
          if(this.size)this.onDrop('incomplete');
          const gap=(id-this.id+256)%256;if(gap>1)this.onDrop('sequence',gap-1);
          this.resetFrame();
        }
        this.id=id;
        this.payload(all.subarray(p+12,p+n));
      }
      p+=n;
    }
    this.pending=all.slice(p);
    if(this.pending.length>65540){this.pending=new Uint8Array();this.onDrop('overflow');}
  }
  payload(data){
    if(!this.size){
      let start=-1;
      for(let i=0;i<data.length;i++)if((i?data[i-1]:this.tail)===255&&data[i]===216){start=i;break;}
      this.tail=data.at(-1)??this.tail;
      if(start<0)return;
      this.frame[0]=255;this.size=1;data=data.subarray(start);
    }
    if(this.size+data.length>this.frame.length){this.onDrop('overflow');this.resetFrame();return;}
    this.frame.set(data,this.size);this.size+=data.length;
    const end=this.scan();
    if(end>0){const jpg=this.frame.slice(0,end),rest=this.frame.slice(end,this.size);this.resetFrame();this.onFrame(jpg);if(rest.length)this.payload(rest);}
    else if(end===-2){this.onDrop('invalid-jpeg');this.resetFrame();}
  }
  scan(){
    const b=this.frame,n=this.size;let p=this.cursor;
    while(p<n){
      if(this.entropy){
        while(p<n&&b[p]!==255)p++;
        if(p+1>=n){this.cursor=p;return -1;}
        const m=b[p+1];
        if(m===0||m>=208&&m<=215){p+=2;continue;}
        if(m===255){p++;continue;}
        this.entropy=false;
      }
      if(p+1>=n){this.cursor=p;return -1;}
      if(b[p]!==255)return -2;
      const marker=b[p+1];
      if(marker===255){p++;continue;}
      if(marker===217)return p+2;
      if(marker===216||marker===0)return -2;
      if(marker===1||marker>=208&&marker<=215){p+=2;continue;}
      if(p+3>=n){this.cursor=p;return -1;}
      const length=b[p+2]*256+b[p+3];if(length<2)return -2;
      if(p+2+length>n){this.cursor=p;return -1;}
      p+=2+length;if(marker===218)this.entropy=true;
    }
    this.cursor=p;return -1;
  }
}
