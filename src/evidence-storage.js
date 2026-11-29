// Server-only adapter. Credentials never leave the backend.
function createEvidenceStorage({baseUrl,apiKey,fetchImpl=fetch}) {
  const bucket='fieldconnect-evidence';
  const root=String(baseUrl||'').replace(/\/$/,'');
  const objectPath=path=>bucket+'/'+path.split('/').map(encodeURIComponent).join('/');
  const unavailable=()=>Object.assign(new Error('No se pudo acceder al almacenamiento. Intenta nuevamente.'),{status:503});
  async function request(path,options={},allowed=[]){
    if(!root||!apiKey)throw unavailable();
    try{
      const r=await fetchImpl(root+'/storage/v1/'+path,{...options,headers:{apikey:apiKey,Authorization:'Bearer '+apiKey,...options.headers},signal:AbortSignal.timeout(30000)});
      if(!r.ok&&!allowed.includes(r.status)){console.error('Storage request failed',path.split('/')[0],r.status);throw unavailable();}return r;
    }catch(err){console.error('Storage unavailable',path.split('/')[0],err.name);throw unavailable();}
  }
  async function privateBucket(){
    let r=await request('bucket/'+bucket,{},[400,404]);
    let info=await r.json();
    const missing=r.status===404||(r.status===400&&(info.message==='Bucket not found'||info.error==='Bucket not found'||info.code==='NoSuchBucket'));
    if(missing){
      await request('bucket',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:bucket,name:bucket,public:false,file_size_limit:5*1024*1024,allowed_mime_types:['image/jpeg','image/png','image/webp','application/pdf']})},[409]);
      r=await request('bucket/'+bucket);
      info=await r.json();
    }
    if(!r.ok||info.public!==false)throw unavailable();
  }
  return {
    async upload(path,bytes,mime){await privateBucket();await request('object/'+objectPath(path),{method:'POST',headers:{'Content-Type':mime,'x-upsert':'false'},body:bytes});},
    async remove(path){await request('object/'+bucket,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({prefixes:[path]})});},
    async sign(path){
      await privateBucket();
      const r=await request('object/sign/'+objectPath(path),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({expiresIn:60})});
      const data=await r.json();
      if(typeof data.signedURL!=='string'||!data.signedURL.startsWith('/object/sign/'))throw unavailable();
      return root+'/storage/v1'+data.signedURL;
    }
  };
}
module.exports = createEvidenceStorage;
