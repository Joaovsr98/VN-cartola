import http from 'node:http';
const origin=new URL(process.env.PORTABLE_ORIGIN||'http://localhost:3001');
const request=http.get({hostname:'127.0.0.1',port:Number(process.env.PORT||3001),path:'/api/beta/status',headers:{Host:origin.host},timeout:3000},response=>{
 let body='';response.setEncoding('utf8');response.on('data',chunk=>body+=chunk);
 response.on('end',()=>{try{if(response.statusCode!==200||JSON.parse(body).enabled!==true||response.headers['x-vn-runtime']!=='portable-lab')process.exitCode=1;}catch{process.exitCode=1;}});
 response.on('error',()=>{process.exitCode=1;});
});
request.on('timeout',()=>request.destroy(Error('Health timeout')));
request.on('error',()=>{process.exitCode=1;});
