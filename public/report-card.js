// Browser-local PNG rendering. No external images, uploads, or dependencies.
export function paginateReport(message,measure,maxWidth=920,linesPerPage=21){
 if(typeof message!=='string'||typeof measure!=='function'||maxWidth<=0||!Number.isInteger(linesPerPage)||linesPerPage<1)throw Error('Formato de relatório inválido.');
 const lines=[];
 for(const raw of message.split('\n')){
  const line=raw.replace(/\*/g,'');
  if(!line.trim()){lines.push('');continue;}
  let current='';
  for(const word of line.trim().split(/\s+/u)){
   const candidate=current?current+' '+word:word;
   if(measure(candidate)<=maxWidth){current=candidate;continue;}
   if(current){lines.push(current);current='';}
   for(const char of Array.from(word)){
    if(current&&measure(current+char)>maxWidth){lines.push(current);current='';}
    current+=char;
   }
  }
  if(current)lines.push(current);
 }
 const pages=[];
 for(let i=0;i<lines.length;i+=linesPerPage)pages.push(lines.slice(i,i+linesPerPage));
 return pages.length?pages:[[]];
}
export function makeReportPages(message){
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
 if(!ctx)throw Error('Seu navegador não oferece exportação de imagens.');
 ctx.font='34px system-ui, sans-serif';
 return paginateReport(message,txt=>ctx.measureText(txt).width);
}
export async function downloadReportPage({lines,round,key,page,total,provisional}){
 const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=1350;
 const ctx=canvas.getContext('2d');if(!ctx)throw Error('Exportação de imagem indisponível.');
 const gradient=ctx.createLinearGradient(0,0,1080,canvas.height);gradient.addColorStop(0,'#152435');gradient.addColorStop(1,'#24394a');ctx.fillStyle=gradient;ctx.fillRect(0,0,canvas.width,canvas.height);
 ctx.fillStyle='#dfb74e';ctx.fillRect(0,0,1080,12);ctx.font='bold 42px system-ui, sans-serif';ctx.fillText('VN ARENA',80,94);
 ctx.font='28px system-ui, sans-serif';ctx.fillStyle='#e0e7ee';ctx.fillText('PERNAS DE PAU  •  RODADA '+round+'  •  '+page+'/'+total,80,143);
 ctx.fillStyle='#dfb74e';ctx.fillRect(80,170,920,2);
 ctx.font='bold 25px system-ui, sans-serif';ctx.fillStyle='#f1d691';ctx.fillText(provisional?'APURAÇÃO PARCIAL / PROVISÓRIA':'RESULTADOS REGISTRADOS',80,214);
 ctx.font='34px system-ui, sans-serif';ctx.fillStyle='#ffffff';
 lines.forEach((line,i)=>ctx.fillText(line,80,270+i*48,920));
 ctx.fillStyle='#dfb74e';ctx.fillRect(80,1290,920,2);ctx.font='24px system-ui, sans-serif';ctx.fillStyle='#e0e7ee';ctx.fillText('VN ARENA  •  CENTRAL DE COMUNICAÇÃO',80,1328);
 const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));if(!blob)throw Error('Falha ao gerar PNG.');
 const url=URL.createObjectURL(blob);
 try{const link=document.createElement('a');link.href=url;link.download='vn-arena-r'+round+'-'+key+'-'+page+'.png';document.body.append(link);link.click();link.remove();}
 finally{setTimeout(()=>URL.revokeObjectURL(url),10000);}
}
