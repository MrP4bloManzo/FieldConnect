const test=require('node:test');
const assert=require('node:assert/strict');
const createStorage=require('../src/evidence-storage');
test('Storage provisions a private bucket when missing is reported as HTTP 400',async()=>{
  const calls=[];let exists=false;
  const storage=createStorage({baseUrl:'https://storage.test',apiKey:'private-test-key',fetchImpl:async(url,options)=>{
    calls.push({url,options});
    if(url.endsWith('/bucket/fieldconnect-evidence'))return exists?Response.json({public:false}):Response.json({message:'Bucket not found'},{status:400});
    if(url.endsWith('/bucket')){const body=JSON.parse(options.body);assert.equal(body.public,false);assert.equal(body.file_size_limit,5*1024*1024);exists=true;return Response.json({});}
    if(url.includes('/object/sign/')){assert.equal(JSON.parse(options.body).expiresIn,60);return Response.json({signedURL:'/object/sign/fieldconnect-evidence/1/file.png?token=test'});}
    return Response.json({});
  }});
  await storage.upload('1/file.png',new Uint8Array([1]),'image/png');
  assert.ok(calls.some(x=>x.url.includes('/object/fieldconnect-evidence/')));
  assert.match(await storage.sign('1/file.png'),/^https:\/\/storage.test\/storage\/v1\/object\/sign\//);
});
test('Storage refuses uploads and signed links if the bucket is public',async()=>{
  let writes=0;
  const storage=createStorage({baseUrl:'https://storage.test',apiKey:'private-test-key',fetchImpl:async(url,options)=>{if(options.method)writes++;return Response.json({public:true});}});
  await assert.rejects(storage.upload('1/file.png',new Uint8Array([1]),'image/png'),{status:503});
  await assert.rejects(storage.sign('1/file.png'),{status:503});assert.equal(writes,0);
});
test('Storage does not treat unrelated HTTP 400 failures as a missing bucket',async()=>{
  let calls=0;
  const storage=createStorage({baseUrl:'https://storage.test',apiKey:'private-test-key',fetchImpl:async()=>{calls++;return Response.json({message:'Invalid JWT'},{status:400});}});
  await assert.rejects(storage.upload('1/file.png',new Uint8Array([1]),'image/png'),{status:503});assert.equal(calls,1);
});
