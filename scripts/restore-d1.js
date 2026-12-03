import {readFileSync,statSync} from 'node:fs';
import {createPortableDb} from '../portable-db.js';
const [source,dest,confirm]=process.argv.slice(2);
try{
 if(!source?.endsWith('.private.sql')||!dest?.endsWith('.sqlite')||confirm!=='--confirm-private-export'||statSync(source).size>128*1024*1024)throw Error();
 const counts=createPortableDb(dest,readFileSync(source,'utf8'));
 console.log(JSON.stringify({ok:true,counts}));
}catch{console.error('Falha: use um export SQL privado e confiável, destino SQLite novo, --confirm-private-export. Nenhum conteúdo do dump exibido.');process.exitCode=1;}
