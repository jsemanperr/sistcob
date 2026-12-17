/* Escenas generativas 3D (canvas 2D). Sin dependencias ni recursos externos.
   window.ESCENAS3D = { utilidades, fabricas: {orbital, graph, flow, city, radar, swarm} }
   Cada fábrica recibe opciones { texto: bool, datos: () => objeto|null } y devuelve { init(w,h,rng), draw(c,w,h,t,dt,pal) }.
   Con texto:false no dibuja etiquetas, montos ni llamadas: solo la forma. */
(()=>{
"use strict";
const TAU=Math.PI*2;
const hash=n=>{const s=Math.sin(n*127.1+311.7)*43758.5453;return s-Math.floor(s)};
const noise=x=>{const i=Math.floor(x),f=x-i,u=f*f*(3-2*f);const a=hash(i);return a+(hash(i+1)-a)*u};
const fbm=x=>noise(x)*.6+noise(x*2.3+9.1)*.28+noise(x*5.1+3.3)*.12;
const rng=seed=>{let a=seed>>>0;return()=>{a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}};
const gauss=r=>(r()+r()+r()+r()-2)/.577;
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const rgba=(c,a)=>`rgba(${c[0]},${c[1]},${c[2]},${a})`;
const MONO='ui-monospace,"SFMono-Regular",Menlo,Consolas,"Liberation Mono",monospace';
const F=(s,w=400)=>`${w} ${s}px ${MONO}`;
const nf=new Intl.NumberFormat("es-MX");
const fmt=v=>nf.format(Math.round(v));
const pad=n=>String(n).padStart(2,"0");
const WHITE=[255,255,255];
const corta=(s,n)=>{s=String(s==null?"":s);return s.length>n?s.slice(0,n-1)+"…":s};

const spriteCache=new Map();
function sprite(col){
  const k=col.join();
  if(spriteCache.has(k))return spriteCache.get(k);
  const c=document.createElement("canvas");c.width=c.height=64;
  const x=c.getContext("2d"),g=x.createRadialGradient(32,32,0,32,32,32);
  g.addColorStop(0,rgba(col,1));g.addColorStop(.25,rgba(col,.55));g.addColorStop(1,rgba(col,0));
  x.fillStyle=g;x.fillRect(0,0,64,64);spriteCache.set(k,c);return c;
}
function glow(c,sp,x,y,s,a){c.globalAlpha=a;c.drawImage(sp,x-s/2,y-s/2,s,s);c.globalAlpha=1}
function callout(c,pal,w,x,y,lx,ly,title,sub,hot){
  c.save();c.globalCompositeOperation="source-over";c.globalAlpha=1;c.lineWidth=1;
  c.font=F(10,600);let tw=c.measureText(title).width;
  if(sub){c.font=F(9);tw=Math.max(tw,c.measureText(sub).width)}
  tw+=14;const bh=sub?31:19;
  let bx=lx>=x?lx:lx-tw;bx=clamp(bx,4,w-tw-4);const by=Math.max(40,ly-bh/2);ly=by+bh/2;
  c.strokeStyle=rgba(pal.ink,.6);c.beginPath();c.moveTo(x,y);c.lineTo(lx>=x?bx:bx+tw,ly);c.stroke();
  c.beginPath();c.arc(x,y,2.5,0,TAU);c.stroke();
  c.fillStyle=rgba(pal.bg,.88);c.fillRect(bx,by,tw,bh);
  c.strokeStyle=hot?rgba(pal.acc,1):rgba(pal.ink,.55);c.strokeRect(bx+.5,by+.5,tw,bh);
  c.textBaseline="middle";c.textAlign="left";
  c.font=F(10,600);c.fillStyle=rgba(hot?pal.acc:pal.ink,1);c.fillText(title,bx+7,by+(sub?10:bh/2+.5));
  if(sub){c.font=F(9);c.fillStyle=rgba(pal.dim,1);c.fillText(sub,bx+7,by+22)}
  c.restore();
}
function tag(c,pal,x,y,text,hot){
  c.save();c.globalCompositeOperation="source-over";c.font=F(9,600);
  const tw=c.measureText(text).width+12;
  c.fillStyle=hot?rgba(pal.acc,1):rgba(pal.bg,.9);c.fillRect(x-tw/2,y-8,tw,16);
  c.strokeStyle=rgba(hot?pal.acc:pal.ink,.7);c.lineWidth=1;c.strokeRect(x-tw/2+.5,y-7.5,tw,16);
  c.fillStyle=hot?rgba(pal.bg,1):rgba(pal.ink,1);c.textAlign="center";c.textBaseline="middle";c.fillText(text,x,y+.5);
  c.restore();
}
const bz=(a,b,s)=>{const m=1-s;return m*m*m*a+3*m*m*s*a+3*m*s*s*b+s*s*s*b};
const bzx=(a,b,s)=>{const m=1-s,d=(b-a)/2;return m*m*m*a+3*m*m*s*(a+d)+3*m*s*s*(b-d)+s*s*s*b};
const opc=o=>({texto:!(o&&o.texto===false),datos:(o&&o.datos)||(()=>null)});

/* 1. Motor orbital */
function orbital(o){
  o=opc(o);let P;
  return{
    init(w,h,r){
      P=[];
      for(let i=0;i<2800;i++){
        const b=r();let rad=b<.22?.16+r()*.12:b<.78?.5+gauss(r)*.11:.22+r()*.8;
        rad=clamp(rad,.07,1.08);
        P.push({r:rad,a:r()*TAU,sp:.2/Math.pow(rad,1.5),z:(r()-.5)*.06*(1.25-rad),k:r()<.1?2:r()<.48?1:0});
      }
    },
    draw(c,w,h,t,dt,pal){
      c.globalCompositeOperation="source-over";c.fillStyle=rgba(pal.bg,.2);c.fillRect(0,0,w,h);
      c.globalCompositeOperation="lighter";
      const cx=w/2,cy=h*.52,R=Math.min(w*.47,h*.8),tilt=.38+.05*Math.sin(t*.3);
      c.lineWidth=1;c.strokeStyle=rgba(pal.acc,.045);
      for(let k=0;k<36;k++){
        const f=.22+.78*k/35;
        c.beginPath();
        c.ellipse(cx,cy,R*f,R*tilt*f*(.55+.45*Math.sin(t*.35+k*.19)),Math.sin(t*.17+k*.12)*.38,0,TAU);
        c.stroke();
      }
      const p0=new Path2D,p1=new Path2D,p2=new Path2D;
      for(const p of P){
        p.a+=p.sp*dt*1.5;
        const x=cx+Math.cos(p.a)*p.r*R,y=cy+Math.sin(p.a)*p.r*R*tilt-p.z*R;
        if(p.k===0)p0.rect(x,y,1,1);else if(p.k===1)p1.rect(x,y,1.5,1.5);else p2.rect(x-1,y-1,2.2,2.2);
      }
      c.fillStyle=rgba(pal.acc,.5);c.fill(p0);
      c.fillStyle=rgba(pal.acc2,.45);c.fill(p1);
      c.fillStyle=rgba(WHITE,.75);c.fill(p2);
      c.save();c.translate(cx,cy);c.scale(1,tilt);
      const g=c.createRadialGradient(0,0,0,0,0,R*.34);
      g.addColorStop(0,rgba(pal.acc2,.06));g.addColorStop(.5,rgba(pal.acc,.025));g.addColorStop(1,rgba(pal.acc,0));
      c.fillStyle=g;c.beginPath();c.arc(0,0,R*.34,0,TAU);c.fill();c.restore();
      if(!o.texto)return;
      const d=o.datos()||{};
      callout(c,pal,w,cx+R*.5,cy-R*tilt*.2,cx+R*.5+28,cy-R*tilt*.2-46,d.a1||"BLOQUEADAS",d.a2||"",true);
      callout(c,pal,w,cx-R*.52,cy+R*tilt*.1,cx-R*.52-22,cy+R*tilt*.1-52,d.b1||"RETENIDAS",d.b2||"");
      callout(c,pal,w,cx+R*.16,cy+R*tilt*.26,cx+R*.16+40,cy+R*tilt*.26+50,d.c1||"NÚCLEO",d.c2||"");
    }
  };
}

/* 2. Grafo de memoria */
function graph(o){
  o=opc(o);let N,E0,E1,LB;
  return{
    init(w,h,r){
      const CL=[{c:[.36,-.2,.05],s:.19,n:400,k:0},{c:[-.3,.24,0],s:.3,n:430,k:1},{c:[-.56,-.36,.2],s:.13,n:110,k:1},{c:[.5,.42,-.25],s:.12,n:100,k:1}];
      N=[];E0=[];E1=[];LB=[];
      CL.forEach((cl,ci)=>{
        const start=N.length;
        for(let i=0;i<cl.n;i++){
          const f=i===0?0:1;
          N.push({x:cl.c[0]+gauss(r)*cl.s*f,y:cl.c[1]+gauss(r)*cl.s*.8*f,z:cl.c[2]+gauss(r)*cl.s*f,k:cl.k,s:i===0?1:Math.pow(r(),3),ph:r()*TAU,sx:0,sy:0,p:1});
        }
        for(let i=start+1;i<N.length;i++){
          let best=-1,bd=9;
          for(let q=0;q<6;q++){const j=start+Math.floor(r()*cl.n);if(j===i)continue;const d=Math.hypot(N[i].x-N[j].x,N[i].y-N[j].y,N[i].z-N[j].z);if(d<bd){bd=d;best=j}}
          if(best>=0)(cl.k?E1:E0).push(i,best);
          if(r()<(cl.k?.1:.35))(cl.k?E1:E0).push(i,start);
        }
        const per=ci<2?4:1;
        for(let q=0;q<per;q++)LB.push(start+1+Math.floor(r()*(cl.n-1)));
      });
    },
    draw(c,w,h,t,dt,pal){
      c.globalCompositeOperation="source-over";c.fillStyle=rgba(pal.bg,1);c.fillRect(0,0,w,h);
      c.globalCompositeOperation="lighter";
      const cx=w/2,cy=h*.52,S=Math.min(w,h)*.92,an=t*.09,ca=Math.cos(an),sa=Math.sin(an);
      for(const n of N){
        const X=n.x*ca-n.z*sa,Z=n.x*sa+n.z*ca,p=1.7/(1.7+Z);
        n.p=p;n.sx=cx+X*S*p;n.sy=cy+(n.y+Math.sin(t*.6+n.ph)*.007)*S*p;
      }
      c.lineWidth=1;
      c.beginPath();for(let i=0;i<E1.length;i+=2){const a=N[E1[i]],b=N[E1[i+1]];c.moveTo(a.sx,a.sy);c.lineTo(b.sx,b.sy)}
      c.strokeStyle=rgba(pal.acc2,.09);c.stroke();
      c.beginPath();for(let i=0;i<E0.length;i+=2){const a=N[E0[i]],b=N[E0[i+1]];c.moveTo(a.sx,a.sy);c.lineTo(b.sx,b.sy)}
      c.strokeStyle=rgba(pal.acc,.14);c.stroke();
      const s0=sprite(pal.acc),s1=sprite(pal.acc2);
      for(const n of N){
        const tw=.55+.45*Math.sin(t*1.3+n.ph*3);
        glow(c,n.k?s1:s0,n.sx,n.sy,(n.k?7:5)+n.s*26*n.p,(n.k?.3:.5)*tw+.12);
      }
      c.fillStyle=rgba(WHITE,.8);
      for(const n of N)if(n.s>.35)c.fillRect(n.sx-.8,n.sy-.8,1.6,1.6);
      c.globalCompositeOperation="source-over";
      const cyc=t/3.2,si=Math.floor(cyc)%LB.length,u=cyc-Math.floor(cyc);
      const sel=N[LB[si]];
      c.lineWidth=1;
      [12,26,46,78].forEach((rr,i)=>{c.strokeStyle=rgba(pal.acc,(.75-i*.17)*(i===3?1-u:1));c.beginPath();c.arc(sel.sx,sel.sy,rr+(i===3?u*26:0),0,TAU);c.stroke()});
      if(!o.texto)return;
      const d=o.datos()||{},NM=(d.nombres&&d.nombres.length?d.nombres:["notas","recuerdos","pendientes"]);
      c.font=F(9);c.textBaseline="middle";c.textAlign="left";
      LB.forEach((id,i)=>{if(i===si)return;const n=N[id];c.fillStyle=rgba(pal.ink,.6);c.fillRect(n.sx-1.5,n.sy-1.5,3,3);c.fillStyle=rgba(pal.dim,1);c.fillText(corta(NM[i%NM.length],26),n.sx+7,n.sy)});
      c.strokeStyle=rgba(pal.acc,.5);c.beginPath();c.moveTo(0,sel.sy);c.lineTo(w,sel.sy);c.stroke();
      const right=sel.sx<w*.55;
      callout(c,pal,w,sel.sx,sel.sy,sel.sx+(right?64:-64),sel.sy-30,corta(NM[si%NM.length],28),d.sub||"",true);
    }
  };
}

/* 3. Flujo: hebras que convergen y se reparten */
function flow(o){
  o=opc(o);let ST,PA,YS;
  const DEF_IN=[["ingresos",1]],DEF_OUT=[["gastos",1]];
  let IN=DEF_IN,OUT=DEF_OUT,firma="";
  const LO=[.13,.24,.455,.2,.11],HI=[.9,.8,.585,.84,.92];
  function cn(){return[Math.max(1,IN.length),4,2,5,Math.max(1,OUT.length)]}
  function reparte(r){
    const C=cn(),pick=(arr,u)=>{const tot=arr.reduce((s,a)=>s+Math.max(a[1],0),0)||1;let acc=0;for(let i=0;i<arr.length;i++){acc+=Math.max(arr[i][1],0)/tot;if(u<=acc)return i}return arr.length-1};
    ST=[];
    for(let i=0;i<340;i++){
      const a=o.texto?pick(IN,r()):Math.floor(Math.pow(r(),1.7)*C[0]),b=o.texto?pick(OUT,r()):Math.floor(r()*C[4]);
      ST.push({n:[a,Math.floor(r()*4),Math.floor(r()*2),Math.floor(r()*5),b],j:[gauss(r),gauss(r),gauss(r),gauss(r),gauss(r)],k:r()<.1?2:r()<.38?1:0});
    }
    PA=[];for(let i=0;i<180;i++)PA.push({s:Math.floor(r()*ST.length),u:r()*4,v:.45+r()*.9,k:r()<.25});
    YS=new Float32Array(ST.length*5);
  }
  let R0=null;
  return{
    init(w,h,r){
      if(!o.texto){IN=[0,1,2,3,4,5].map(i=>["",1]);OUT=[0,1,2,3,4,5,6,7].map(i=>["",1])}
      R0=r;reparte(r);
    },
    draw(c,w,h,t,dt,pal){
      if(o.texto){
        const d=o.datos();
        if(d&&d.entradas&&d.salidas){
          const f=JSON.stringify([d.entradas,d.salidas]);
          if(f!==firma){firma=f;IN=d.entradas.length?d.entradas.slice(0,6):DEF_IN;OUT=d.salidas.length?d.salidas.slice(0,8):DEF_OUT;reparte(rng(77))}
        }
      }
      const CN=cn();
      c.globalCompositeOperation="source-over";c.fillStyle=rgba(pal.bg,1);c.fillRect(0,0,w,h);
      const X=(w<520?[.27,.41,.5,.59,.73]:[.18,.37,.5,.63,.82]).map(f=>f*w);
      const Y=(col,i)=>h*(LO[col]+(HI[col]-LO[col])*(i+.5)/CN[col])+Math.sin(t*.5+col*2.1+i*1.3)*(col===0||col===4?2:5);
      const J=[h*(HI[0]-LO[0])/CN[0]*.3,7,3,7,h*(HI[4]-LO[4])/CN[4]*.3];
      ST.forEach((s,i)=>{for(let k=0;k<5;k++)YS[i*5+k]=Y(k,Math.min(s.n[k],CN[k]-1))+s.j[k]*J[k]});
      c.globalCompositeOperation="lighter";c.lineWidth=1;
      const cols=[rgba(pal.acc,.11),rgba(pal.acc2,.12),rgba(WHITE,.22)];
      for(let b=0;b<3;b++){
        c.beginPath();
        ST.forEach((s,i)=>{
          if(s.k!==b)return;
          c.moveTo(X[0],YS[i*5]);
          for(let k=0;k<4;k++){const d=(X[k+1]-X[k])/2;c.bezierCurveTo(X[k]+d,YS[i*5+k],X[k+1]-d,YS[i*5+k+1],X[k+1],YS[i*5+k+1])}
        });
        c.strokeStyle=cols[b];c.stroke();
      }
      const s0=sprite(pal.acc),s1=sprite(pal.acc2);
      for(const p of PA){
        p.u+=dt*p.v*.55;if(p.u>=4){p.u-=4;p.s=Math.floor(hash(p.s*3.7+t)*ST.length)}
        const k=Math.floor(p.u),s=p.u-k,i=p.s*5+k;
        const x=bzx(X[k],X[k+1],s),y=bz(YS[i],YS[i+1],s);
        glow(c,p.k?s1:s0,x,y,p.k?11:8,.9);
      }
      c.globalCompositeOperation="source-over";
      c.textBaseline="middle";
      const HD=["ENTRADAS","CUENTAS","J.O.S.","PRESUP.","SALIDAS"];
      for(let col=0;col<5;col++){
        c.strokeStyle=rgba(pal.dim,.35);c.lineWidth=1;c.setLineDash([2,4]);
        c.beginPath();c.moveTo(X[col]+.5,h*.085);c.lineTo(X[col]+.5,h*.95);c.stroke();c.setLineDash([]);
        if(o.texto&&(w>=520||col===0||col===4)){c.font=F(9,600);c.textAlign="center";c.fillStyle=rgba(col===2?pal.acc:pal.dim,1);c.fillText(HD[col],X[col],h*.062+14)}
        for(let i=0;i<CN[col];i++){
          const y=Y(col,i);
          c.fillStyle=rgba(pal.bg,1);c.fillRect(X[col]-3.5,y-3.5,7,7);
          c.strokeStyle=rgba(col===2?pal.acc2:pal.ink,1);c.strokeRect(X[col]-3,y-3,6,6);
        }
      }
      if(!o.texto)return;
      const lab=(arr,col,align,dx)=>arr.forEach((n,i)=>{
        const y=Y(col,i);c.textAlign=align;
        c.font=F(10,500);c.fillStyle=rgba(pal.ink,1);c.fillText(corta(n[0],14),X[col]+dx,y-6);
        c.font=F(9);c.fillStyle=rgba(col?pal.acc2:pal.acc,1);c.fillText("$"+fmt(n[1]),X[col]+dx,y+6);
      });
      lab(IN,0,"right",-10);lab(OUT,4,"left",10);
      const d=o.datos()||{};
      tag(c,pal,X[2],h*.52,"SALDO $"+fmt(d.saldo||0),true);
    }
  };
}

/* 4. Ciudad de puntos */
function city(o){
  o=opc(o);let P,n,SX,SY,B,TW;
  return{
    init(w,h,r){
      const pts=[];TW=[];const G=20,cell=2/G;
      for(let i=0;i<G;i++)for(let j=0;j<G;j++){
        const x0=-1+i*cell,z0=-1+j*cell,d=Math.hypot(x0+cell/2,z0+cell/2);
        let H=Math.pow(r(),1.8)*(1.25-d*.85);
        if(r()<.2||H<.03)continue;
        H=Math.min(H,.95);const bw=cell*(.55+r()*.3),m=Math.floor(18+H*300);
        for(let k=0;k<m;k++){
          const f=Math.floor(r()*5);let x,y,z;
          if(f===4){x=x0+r()*bw;z=z0+r()*bw;y=H}
          else{y=r()*H;if(r()<.6)y=Math.round(y*36)/36;
            if(f<2){x=x0+(f?bw:0);z=z0+r()*bw}else{z=z0+(f===3?bw:0);x=x0+r()*bw}}
          pts.push(x,y,z);
        }
        TW.push({x:x0+bw/2,z:z0+bw/2,H});
      }
      for(let i=0;i<1200;i++)pts.push((r()-.5)*2.4,0,(r()-.5)*2.4);
      TW.sort((a,b)=>b.H-a.H);TW=TW.slice(0,3);
      P=new Float32Array(pts);n=P.length/3;SX=new Float32Array(n);SY=new Float32Array(n);B=new Uint8Array(n);
    },
    draw(c,w,h,t,dt,pal){
      c.globalCompositeOperation="source-over";c.fillStyle=rgba(pal.bg,1);c.fillRect(0,0,w,h);
      const S=Math.min(w*.47,h*.58),cx=w/2,cy=h*.74,th=t*.1+.6,ca=Math.cos(th),sa=Math.sin(th),ys=(t*.11)%1*.95,fl=Math.floor(t*9);
      const pr=(x,y,z)=>[cx+(x*ca-z*sa)*S,cy+(x*sa+z*ca)*S*.45-y*S*.9];
      c.strokeStyle=rgba(pal.ink,.22);c.lineWidth=1;c.beginPath();
      [[-1.2,-1.2],[1.2,-1.2],[1.2,1.2],[-1.2,1.2]].forEach((q,i)=>{const p=pr(q[0],0,q[1]);i?c.lineTo(p[0],p[1]):c.moveTo(p[0],p[1])});c.closePath();c.stroke();
      for(let i=0;i<n;i++){
        const x=P[i*3],y=P[i*3+1],z=P[i*3+2],Z=x*sa+z*ca;
        SX[i]=cx+(x*ca-z*sa)*S;SY[i]=cy+Z*S*.45-y*S*.9;
        B[i]=hash(i+fl*.37)<.05?9:(y>0&&Math.abs(y-ys)<.011)?3:Z>.35?2:Z>-.35?1:0;
      }
      const sz=[1,1.2,1.5,2.4],al=[.3,.55,.9,1];
      for(let b=0;b<4;b++){
        c.fillStyle=rgba(b===3?pal.acc:pal.ink,al[b]);const s=sz[b];
        for(let i=0;i<n;i++)if(B[i]===b)c.fillRect(SX[i],SY[i],s,s);
      }
      if(!o.texto)return;
      const x0=18,yT=cy-.95*S*.9,yS=cy-ys*S*.9;
      c.strokeStyle=rgba(pal.dim,1);c.beginPath();c.moveTo(x0+.5,yT);c.lineTo(x0+.5,cy);
      for(let k=0;k<=10;k++){const yy=cy+(yT-cy)*k/10;c.moveTo(x0,yy);c.lineTo(x0+(k%5?4:8),yy)}c.stroke();
      c.fillStyle=rgba(pal.ink,1);c.fillRect(x0-4,yS-1,18,2);
      c.font=F(9);c.textAlign="left";c.textBaseline="middle";c.fillText("CORTE "+ys.toFixed(2),x0+18,yS);
      const d=o.datos()||{},S3=(d.sitios||[]).slice(0,3);
      TW.forEach((b,i)=>{if(!S3[i])return;const p=pr(b.x,b.H,b.z);callout(c,pal,w,p[0],p[1],p[0]+(i%2?-44:44),p[1]-30-i*8,corta(S3[i][0],22),S3[i][1],!!S3[i][2])});
    }
  };
}

/* 5. Radar */
function radar(o){
  o=opc(o);let CH,BL;
  return{
    init(w,h,r){
      CH=[];BL=[];
      for(let i=0;i<52;i++)CH.push({a:r()*TAU,b:r()*TAU,s:(r()-.5)*.12,hot:r()<.1});
      for(let i=0;i<64;i++)BL.push({a:r()*TAU,d:.1+r()*.44,hot:r()<.14,id:i});
    },
    draw(c,w,h,t,dt,pal){
      c.globalCompositeOperation="source-over";c.fillStyle=rgba(pal.bg,1);c.fillRect(0,0,w,h);
      c.globalCompositeOperation="lighter";
      const cx=w*.5,cy=h*.53,R=Math.min(w*.46,h*.43),sa=t*.85;
      const pa=new Path2D,pb=new Path2D,r0=R*.56;
      for(const q of CH){
        const a=q.a+t*q.s,b=q.b-t*q.s*.7,m=(a+b)/2,p=q.hot?pb:pa;
        p.moveTo(cx+Math.cos(a)*r0,cy+Math.sin(a)*r0);
        p.quadraticCurveTo(cx+Math.cos(m)*r0*.12,cy+Math.sin(m)*r0*.12,cx+Math.cos(b)*r0,cy+Math.sin(b)*r0);
      }
      c.lineWidth=1;c.strokeStyle=rgba(pal.acc,.16);c.stroke(pa);
      c.lineWidth=1.6;c.strokeStyle=rgba(pal.acc2,.6);c.stroke(pb);
      c.lineWidth=1;c.strokeStyle=rgba(pal.acc,.3);
      for(const f of[.2,.38,.56,.6,.86]){c.beginPath();c.arc(cx,cy,R*f,0,TAU);c.stroke()}
      c.beginPath();for(let k=0;k<12;k++){const a=k/12*TAU;c.moveTo(cx+Math.cos(a)*R*.2,cy+Math.sin(a)*R*.2);c.lineTo(cx+Math.cos(a)*R*.56,cy+Math.sin(a)*R*.56)}
      c.strokeStyle=rgba(pal.acc,.1);c.stroke();
      c.lineCap="butt";
      for(let row=0;row<4;row++){
        const rr=R*(.642+row*.055),segs=72+row*12,st=TAU/segs;
        c.lineWidth=R*.034;c.beginPath();
        for(let k=0;k<segs;k++){
          const ph=Math.floor(t*(1.4+row*.5)+hash(k*3.1+row*7)*3);
          if(hash(row*91.7+k*13.1+ph*5.3)>.6){const a0=k*st+t*.03*(row%2?1:-1);c.moveTo(cx+Math.cos(a0)*rr,cy+Math.sin(a0)*rr);c.arc(cx,cy,rr,a0,a0+st*.62)}
        }
        c.strokeStyle=rgba(row%2?pal.ink:pal.acc,row%2?.5:.6);c.stroke();
      }
      c.lineWidth=1.4;c.beginPath();
      const pr=new Path2D;
      for(let i=0;i<220;i++){
        const a=i/220*TAU,len=R*(.015+.15*Math.pow(fbm(i*.11+t*.5),1.6)),hot=hash(i*.77+Math.floor(t*.5))>.95;
        const p=hot?pr:c;
        p.moveTo(cx+Math.cos(a)*R*.885,cy+Math.sin(a)*R*.885);p.lineTo(cx+Math.cos(a)*(R*.885+len),cy+Math.sin(a)*(R*.885+len));
      }
      c.strokeStyle=rgba(pal.acc,.75);c.stroke();c.strokeStyle=rgba(pal.acc2,1);c.stroke(pr);
      c.lineCap="round";
      for(let i=0;i<3;i++){
        const a0=t*.22*(i%2?-1:1)+i*2.2;
        c.lineWidth=R*.028;c.strokeStyle=rgba(pal.acc2,.8);c.beginPath();c.arc(cx,cy,R*(.27+.1*i),a0,a0+.75+.2*Math.sin(t+i));c.stroke();
        c.lineWidth=R*.012;c.strokeStyle=rgba(WHITE,.7);c.beginPath();c.arc(cx,cy,R*(.31+.1*i),a0+2.4,a0+3.5);c.stroke();
      }
      c.lineCap="butt";
      for(let i=0;i<30;i++){
        c.beginPath();c.moveTo(cx,cy);c.arc(cx,cy,R*.86,sa-(i+1)*.032,sa-i*.032);c.closePath();
        c.fillStyle=rgba(pal.acc,.1*(1-i/30));c.fill();
      }
      c.lineWidth=1.2;c.strokeStyle=rgba(WHITE,.9);c.beginPath();c.moveTo(cx,cy);c.lineTo(cx+Math.cos(sa)*R*.86,cy+Math.sin(sa)*R*.86);c.stroke();
      const s0=sprite(pal.acc),s1=sprite(pal.acc2);let best=null,ba=0;
      for(const b of BL){
        const da=(((sa-b.a)%TAU)+TAU)%TAU,al=Math.max(0,1-da/2.4);
        if(al<=0)continue;
        const x=cx+Math.cos(b.a)*b.d*R,y=cy+Math.sin(b.a)*b.d*R;
        glow(c,b.hot?s1:s0,x,y,b.hot?22:12,al);
        if(b.hot&&al>ba){ba=al;best={x,y,b}}
      }
      c.globalCompositeOperation="source-over";
      if(!o.texto)return;
      const d=o.datos()||{},L=d.intrusos||[];
      if(best&&ba>.3&&L.length){const it=L[best.b.id%L.length];callout(c,pal,w,best.x,best.y,best.x+(best.x>cx?40:-40),best.y-28,corta(it[0],30),corta(it[1],34),true)}
      c.font=F(9);c.fillStyle=rgba(pal.dim,1);c.textAlign="center";c.textBaseline="middle";
      ["E","S","O","N"].forEach((l,i)=>{const a=i/4*TAU;c.fillText(l,cx+Math.cos(a)*R*1.09,cy+Math.sin(a)*R*1.09)});
    }
  };
}

/* 6. Enjambre */
function swarm(o){
  o=opc(o);let AG,SUB,PU,acc;
  const MX=[.26,.5,.74];
  return{
    init(w,h,r){
      AG=[];SUB=[];PU=[];acc=0;
      MX.forEach((mx,m)=>{for(let q=-1;q<=1;q++)SUB.push({x:mx+q*.085,y:.4,m})});
      const rows=10;
      for(let i=0;i<rows;i++){
        const cnt=Math.round(8+25*Math.sin(Math.PI*(i+.7)/(rows+.4))),wv=.1+.36*Math.sin(Math.PI*(i+.9)/(rows+.8));
        for(let k=0;k<cnt;k++){
          const x=.5+(cnt>1?k/(cnt-1)-.5:0)*2*wv,y=.51+i*.033;
          let best=0,bd=9;SUB.forEach((s,si)=>{const d=Math.abs(s.x-x)+r()*.16;if(d<bd){bd=d;best=si}});
          AG.push({x,y,sub:best,ph:r(),fl:0,k:r()<.12?2:r()<.5?1:0,last:i===rows-1});
        }
      }
    },
    draw(c,w,h,t,dt,pal){
      c.globalCompositeOperation="source-over";c.fillStyle=rgba(pal.bg,1);c.fillRect(0,0,w,h);
      c.globalCompositeOperation="lighter";
      const rx=w*.5,ry=h*.13,my=h*.27;
      c.lineWidth=1;c.beginPath();
      for(const a of AG){const s=SUB[a.sub];c.moveTo(s.x*w,s.y*h);c.lineTo(a.x*w,a.y*h)}
      c.strokeStyle=rgba(pal.acc,.085);c.stroke();
      c.beginPath();
      MX.forEach(mx=>{for(let q=-3;q<=3;q++){const x1=mx*w+q*1.5,ym=(ry+my)/2;c.moveTo(rx+q*1.2,ry);c.bezierCurveTo(rx+q*1.2,ym,x1,ym,x1,my)}});
      SUB.forEach(s=>{for(let q=-1;q<=1;q++){const x0=MX[s.m]*w+q*1.5,ym=(my+s.y*h)/2;c.moveTo(x0,my);c.bezierCurveTo(x0,ym,s.x*w+q,ym,s.x*w+q,s.y*h)}});
      c.strokeStyle=rgba(pal.acc,.4);c.stroke();
      acc+=dt*16;
      while(acc>1){acc--;PU.push({a:Math.floor(hash(t*91.3+PU.length*7.7+acc)*AG.length),u:0})}
      const sp=sprite(pal.acc),sw=sprite(WHITE);
      for(let i=PU.length-1;i>=0;i--){
        const p=PU[i],a=AG[p.a],s=SUB[a.sub];p.u+=dt*2.3;
        if(p.u>=3){a.fl=1;PU.splice(i,1);continue}
        const k=Math.floor(p.u),f=p.u-k;let x,y;
        if(k===0){x=bz(rx,MX[s.m]*w,f);y=bzx(ry,my,f)}
        else if(k===1){x=bz(MX[s.m]*w,s.x*w,f);y=bzx(my,s.y*h,f)}
        else{x=s.x*w+(a.x-s.x)*w*f;y=s.y*h+(a.y-s.y)*h*f}
        glow(c,k<2?sw:sp,x,y,k<2?9:7,.9);
      }
      for(const a of AG)if(a.fl>0){glow(c,sp,a.x*w,a.y*h,26*a.fl+6,a.fl);a.fl-=dt*1.6}
      c.globalCompositeOperation="source-over";
      const sz=clamp(w*.0085,3,6);
      AG.forEach((a,i)=>{
        let k=a.k;if(hash(i*1.31+Math.floor(t*1.4+a.ph*5)*.73)>.9)k=(k+1)%3;
        c.fillStyle=a.fl>.3?rgba(WHITE,1):k===2?rgba(pal.acc,1):k===1?rgba(pal.ink,.9):rgba(pal.dim,.75);
        c.fillRect(a.x*w-sz/2,a.y*h-sz/2,sz,sz);
      });
      const by=h*.92,bx0=w*.3,bx1=w*.7,pg=(t*.07)%1;
      c.strokeStyle=rgba(pal.ink,.22);c.lineWidth=1;c.beginPath();
      AG.forEach((a,i)=>{if(a.last&&i%2===0){c.moveTo(a.x*w,a.y*h+sz);c.lineTo(bx0+(bx1-bx0)*((a.x-.4)/.2*.5+.25),by-4)}});c.stroke();
      c.strokeStyle=rgba(pal.acc2,1);c.strokeRect(bx0+.5,by-3.5,bx1-bx0,7);
      c.fillStyle=rgba(pal.acc2,1);c.fillRect(bx0+2,by-2,(bx1-bx0-4)*pg,4);
      SUB.forEach(s=>{c.fillStyle=rgba(pal.bg,1);c.fillRect(s.x*w-4,s.y*h-4,8,8);c.strokeStyle=rgba(pal.acc,1);c.strokeRect(s.x*w-3.5,s.y*h-3.5,7,7)});
      if(!o.texto)return;
      const d=o.datos()||{},MN=d.ramas||["INVESTIGAR","CONSTRUIR","VERIFICAR"];
      c.font=F(9);c.textAlign="center";c.textBaseline="middle";c.fillStyle=rgba(pal.dim,1);
      c.fillText(d.pie||("ENTREGABLE "+Math.round(pg*100)+"%"),w/2,by+14);
      tag(c,pal,rx,ry,d.centro||"J.O.S.",true);
      MX.forEach((mx,i)=>tag(c,pal,mx*w,my,corta(MN[i]||"",18),false));
    }
  };
}

window.ESCENAS3D={TAU,hash,noise,fbm,rng,gauss,clamp,rgba,F,fmt,pad,corta,sprite,glow,callout,tag,fabricas:{orbital,graph,flow,city,radar,swarm}};
})();
