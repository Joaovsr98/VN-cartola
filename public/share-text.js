// The native WhatsApp hand-off may corrupt decorative emoji on some clients.
// Keep the original for clipboard use; offer a plain-symbol link without altering team names.
const labels=new Map([['🥇','1º'],['🥈','2º'],['🥉','3º'],['👑',''],['⭐',''],['🏆',''],['📅',''],['⚔️',''],['🔄',''],['🤝',''],['📊','']]);
export function compatibleShareText(message){
 if(typeof message!=='string')throw new TypeError('Mensagem inválida.');
 return message.toWellFormed().split('\n').map(line=>{
  for(const [symbol,label] of labels){
   if(line.startsWith(symbol+' '))return (label?label+' ':'')+line.slice(symbol.length+1);
  }
  return line;
 }).join('\n');
}
export function whatsappLink(message,{compatible=true}={}){
 const value=compatible?compatibleShareText(message):message.toWellFormed();
 return 'https://wa.me/?text='+encodeURIComponent(value);
}
