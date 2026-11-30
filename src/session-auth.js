// Opaque credentials are hashed at rest. Browser credentials travel only in an
// HttpOnly cookie; bearer credentials remain available to trusted API clients.
function createSessionAuth({pool,randomUUID,digest,secureCookies=true,allowedOrigins=[]}){
  const cookieName=secureCookies?'__Host-fc_session':'fc_session';
  const origins=new Set(allowedOrigins);
  const validId=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
  const parse=(token,prefix)=>{
    if(typeof token!=='string'||token.length>160)return null;
    const parts=token.split('.');
    return parts.length===3&&parts[0]===prefix&&validId(parts[1])&&/^[0-9a-f-]{72}$/i.test(parts[2])?parts[1]:null;
  };
  const cookie=(value,expire=false)=>cookieName+'='+value+'; Path=/; HttpOnly; '+(secureCookies?'Secure; SameSite=None; Partitioned; ':'SameSite=Lax; ')+'Max-Age='+(expire?0:28800);
  const load=async(id,hash)=>{
    const r=await pool.query("SELECT u.id,u.name,u.email,u.role,u.session_version,s.id AS session_id FROM auth_sessions s JOIN users u ON u.id=s.user_id WHERE s.id=$1 AND ($2::text IS NULL OR s.token_hash=$2) AND s.revoked_at IS NULL AND s.expires_at>NOW() AND s.session_version=u.session_version AND u.active AND u.role IN ('admin','director')",[id,hash||null]);
    return r.rows[0]||null;
  };
  return {
    digest,validId,cookie,
    browserRequestAllowed(req){return req.headers['x-fc-csrf']==='1'&&(origins.has(req.headers.origin)||(!req.headers.origin&&req.headers['sec-fetch-site']==='same-origin'));},
    async authenticate(req){
      const header=req.headers.authorization;
      const cookieToken=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1);
      if(!header&&cookieToken&&!this.browserRequestAllowed(req))return null;
      const token=header?.replace(/^Bearer\s+/i,'')||cookieToken;
      const id=parse(token,'fc1');if(!id)return null;
      return load(id,await digest(token));
    },
    async issue(user){
      const id=randomUUID(),token='fc1.'+id+'.'+randomUUID()+randomUUID();
      await pool.query('INSERT INTO auth_sessions(id,user_id,token_hash,session_version) VALUES($1,$2,$3,$4)',[id,user.id,await digest(token),user.session_version]);
      return token;
    },
    async revoke(id){await pool.query('UPDATE auth_sessions SET revoked_at=COALESCE(revoked_at,NOW()) WHERE id=$1',[id]);},
    async issueSocket(sessionId){
      const id=randomUUID(),token='ws1.'+id+'.'+randomUUID()+randomUUID();
      await pool.query('INSERT INTO auth_socket_tickets(id,session_id,token_hash) VALUES($1,$2,$3)',[id,sessionId,await digest(token)]);return token;
    },
    socketAuthenticator(){
      let sessionId=null,credential=null;
      return async token=>{
        if(sessionId)return token===credential?load(sessionId):null;
        const id=parse(token,'ws1');if(!id)return null;
        const r=await pool.query('DELETE FROM auth_socket_tickets WHERE id=$1 AND token_hash=$2 AND expires_at>NOW() RETURNING session_id',[id,await digest(token)]);
        if(!r.rows[0])return null;sessionId=r.rows[0].session_id;credential=token;
        return load(sessionId);
      };
    },
    async cleanup(){
      await pool.query('DELETE FROM auth_socket_tickets WHERE id IN (SELECT id FROM auth_socket_tickets WHERE expires_at<NOW() LIMIT 100)');
      await pool.query("DELETE FROM auth_sessions WHERE id IN (SELECT id FROM auth_sessions WHERE expires_at<NOW() OR revoked_at<NOW()-INTERVAL '1 day' LIMIT 100)");
      await pool.query('DELETE FROM auth_rate_limits WHERE bucket IN (SELECT bucket FROM auth_rate_limits WHERE reset_at<NOW() LIMIT 100)');
    }
  };
}
module.exports = createSessionAuth;
