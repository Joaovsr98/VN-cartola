import {reconcilePortableDbs} from '../portable-db.js';
import {realpathSync,statSync} from 'node:fs';
const [source,dest,confirm]=process.argv.slice(2);
try{
 if(!source?.endsWith('.sqlite')||!dest?.endsWith('.sqlite')||confirm!=='--confirm-private-snapshots')throw Error();
 const a=statSync(source),b=statSync(dest);
 if(realpathSync(source)===realpathSync(dest)||(a.dev===b.dev&&a.ino===b.ino))throw Error();
 const result=reconcilePortableDbs(source,dest);
 console.log(JSON.stringify(result));if(!result.ok)process.exitCode=1;
}catch{console.error('Reconciliação rejeitada. Use dois snapshots SQLite distintos, privados e íntegros, sem escritores, e --confirm-private-snapshots.');process.exitCode=1;}
