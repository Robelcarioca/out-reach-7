'use client';
import Script from 'next/script';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { INITIAL_LEADS } from '@/lib/leads';

// ─── TYPES ────────────────────────────────────────────────
interface Lead {
  id: number;
  business_name: string;
  industry: string;
  country: string;
  city: string;
  website_url: string;
  contact_email: string;
  website_problem: string;
  problem_detail: string;
  status: string;
  region?: string;
  lastSentAt?: string;
}

interface Reply {
  id: string;
  from: string;
  senderEmail: string;
  subject: string;
  date: string;
  snippet: string;
  leadId: number | null;
  leadName: string | null;
}

interface Cfg {
  yourName: string;
  yourTitle: string;
  portfolioUrl: string;
  geminiKey: string;
  geminiModel: string;
  ejsServiceId: string;
  ejsTemplateId: string;
  ejsPublicKey: string;
  sendDelay: string;
  googleClientId: string;
}

const DEF_CFG: Cfg = {
  yourName:'Robel Gudissa', yourTitle:'Web Design Consultant',
  portfolioUrl:'', geminiKey:'', geminiModel:'gemini-2.5-flash',
  ejsServiceId:'', ejsTemplateId:'', ejsPublicKey:'',
  sendDelay:'8', googleClientId:'',
};

// ─── CONSTANTS ────────────────────────────────────────────
const SENDER = 'robelgudissa0000@gmail.com';
const C = {
  bg:'#080c10', surf:'#0d1520', card:'#0a1118',
  b1:'#1a2535', b2:'#1e2d3d',
  green:'#00c882', blue:'#3b9eff', yellow:'#ffb627',
  red:'#ff4d4d', purple:'#a78bfa',
  text:'#dde4ee', muted:'#7a8fa6', dim:'#3a4f63',
};
const STATUS: Record<string,{color:string;bg:string;label:string}> = {
  new:       {color:'#3b9eff',bg:'rgba(59,158,255,.1)',  label:'New'      },
  contacted: {color:'#ffb627',bg:'rgba(255,182,39,.1)',  label:'Sent'     },
  opened:    {color:'#a78bfa',bg:'rgba(167,139,250,.1)', label:'Opened'   },
  replied:   {color:'#00c882',bg:'rgba(0,200,130,.1)',   label:'Replied'  },
  converted: {color:'#00c882',bg:'rgba(0,200,130,.15)',  label:'Converted'},
  bounced:   {color:'#ff4d4d',bg:'rgba(255,77,77,.1)',   label:'Bounced'  },
};
const IND: Record<string,string> = {
  'Restaurant':'🍽️','Construction':'🏗️','Law Firm':'⚖️','Clinic/Medical':'🏥','Other':'🏢',
};
const PROB_ICON: Record<string,string> = {
  'Missing SSL (HTTP)':'🔓','Outdated Design':'🎨','Non-mobile responsive':'📱',
  'Outdated content':'📅','Broken images':'🖼️','Broken links':'🔗',
  'Slow loading pages':'🐌','Poor navigation':'🧭','Other':'⚠️',
};
const INDUSTRIES = ['Restaurant','Construction','Law Firm','Clinic/Medical','Other'];
const PROBLEMS   = Object.keys(PROB_ICON);
const POLL_MS    = 3 * 60 * 1000;

// ─── STORAGE ──────────────────────────────────────────────
function ls<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
  catch { return fallback; }
}
function lsSet(key: string, val: unknown) {
  if (typeof window === 'undefined') return;
  try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
}

// ─── GEMINI (via Next.js API route — no CORS) ─────────────
// Parse "retry in Xs" from Gemini quota error messages
function parseRetryDelay(msg: string): number {
  const m = msg.match(/retry in ([\d.]+)s/i);
  return m ? Math.ceil(parseFloat(m[1])) * 1000 + 500 : 15000; // default 15s
}

async function callGemini(prompt: string, cfg: Cfg, maxTokens = 600, attempt = 0): Promise<string> {
  const res = await fetch('/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt, maxTokens,
      geminiKey:   cfg.geminiKey,
      geminiModel: cfg.geminiModel || 'gemini-2.5-flash',
    }),
  });
  const data = await res.json();

  // Quota exceeded → wait the exact time Gemini tells us, then retry (max 3 times)
  if (!res.ok) {
    const msg = data.error || `API error ${res.status}`;
    if ((res.status === 429 || msg.toLowerCase().includes('quota')) && attempt < 3) {
      const wait = parseRetryDelay(msg);
      await new Promise(r => setTimeout(r, wait));
      return callGemini(prompt, cfg, maxTokens, attempt + 1);
    }
    throw new Error(msg);
  }
  return data.text;
}

// ONE Gemini call returns both subject + body — halves quota usage
async function aiGenerate(lead: Lead, cfg: Cfg): Promise<{ subject: string; body: string }> {
  const raw = await callGemini(
    `You are ${cfg.yourName || 'Robel Gudissa'}, a web design consultant writing a cold outreach email.

Business: ${lead.business_name}
Industry: ${lead.industry}
Location: ${lead.city}, ${lead.country}
Website: ${lead.website_url}
Problem: ${lead.website_problem} — ${lead.problem_detail}
Your portfolio: ${cfg.portfolioUrl || 'https://yourportfolio.com'}

Reply with EXACTLY this format — two sections, nothing else:

SUBJECT: [one subject line, max 60 chars, professional, references their business]

BODY:
[3-4 paragraph email body only — no subject line inside body]
- Open by referencing their SPECIFIC business and problem immediately
- Mention the exact website issue and a concrete business consequence
- Include exactly: "See examples of my work at ${cfg.portfolioUrl || 'https://yourportfolio.com'}"
- End with: ask for a 15-minute call
- Sign off: ${cfg.yourName || 'Robel Gudissa'}, ${cfg.yourTitle || 'Web Design Consultant'}`, cfg, 700);

  // Parse subject and body from the response
  const subjMatch = raw.match(/^SUBJECT:\s*(.+)/im);
  const bodyMatch = raw.match(/^BODY:\s*\n([\s\S]+)/im);

  const subject = subjMatch
    ? subjMatch[1].trim().replace(/^["']|["']$/g, '')
    : `Quick question about ${lead.business_name}'s website`;
  const body = bodyMatch
    ? bodyMatch[1].trim()
    : raw.replace(/^SUBJECT:.+\n*/im, '').replace(/^BODY:\s*\n*/im, '').trim();

  return { subject, body };
}

// Keep these for backward compat with single-test UI
async function aiEmail(lead: Lead, cfg: Cfg): Promise<string> {
  const { body } = await aiGenerate(lead, cfg);
  return body;
}
async function aiSubject(lead: Lead, cfg: Cfg): Promise<string> {
  const { subject } = await aiGenerate(lead, cfg);
  return subject;
}

// ─── EMAILJS ──────────────────────────────────────────────
async function sendEmail(lead: Lead, body: string, subject: string, cfg: Cfg): Promise<void> {
  // Wait up to 5s for EmailJS to load
  let tries = 0;
  while (!(window as any).emailjs && tries < 50) {
    await new Promise(r => setTimeout(r, 100));
    tries++;
  }
  const ejs = (window as any).emailjs;
  if (!ejs) throw new Error('EmailJS failed to load — refresh the page');

  ejs.init({ publicKey: cfg.ejsPublicKey });

  const result = await ejs.send(cfg.ejsServiceId, cfg.ejsTemplateId, {
    to_email: lead.contact_email,
    to_name:  lead.business_name,
    from_name: cfg.yourName || 'Robel Gudissa',
    reply_to:  SENDER,
    subject,
    email_body: body,
    portfolio_url: cfg.portfolioUrl || '',
    website_url:   lead.website_url,
    website_problem: lead.website_problem,
    industry: lead.industry,
    city:     lead.city,
    country:  lead.country,
  });
  if (result?.status && result.status !== 200) {
    throw new Error(`EmailJS: ${result.text}`);
  }
}

// ─── SMALL UI ─────────────────────────────────────────────
function Spin({ size=14, color=C.green }: { size?: number; color?: string }) {
  return <span style={{
    display:'inline-block', width:size, height:size,
    border:`2px solid ${color}33`, borderTopColor:color,
    borderRadius:'50%', animation:'spin .7s linear infinite', flexShrink:0,
  }}/>;
}

function Badge({ status, small }: { status:string; small?:boolean }) {
  const s = STATUS[status] || { color:C.muted, bg:'rgba(122,143,166,.1)', label:status };
  return <span style={{
    background:s.bg, color:s.color,
    padding: small?'2px 8px':'3px 10px',
    borderRadius:20, fontSize:small?10:11, fontWeight:700,
    border:`1px solid ${s.color}33`, whiteSpace:'nowrap',
    fontFamily:"'IBM Plex Mono',monospace", letterSpacing:'.02em',
  }}>{s.label}</span>;
}

function Field({ label, req, children }: { label:string; req?:boolean; children:React.ReactNode }) {
  return <div style={{ display:'flex', flexDirection:'column', gap:5 }}>
    <label style={{ fontSize:11, color:C.muted, fontWeight:700,
      textTransform:'uppercase', letterSpacing:'.08em' }}>
      {label}{req && <span style={{ color:C.red, marginLeft:4 }}>*</span>}
    </label>
    {children}
  </div>;
}

function SettingSection({ title, accent, children }: { title:string; accent:string; children:React.ReactNode }) {
  return <div className="card" style={{ padding:22, marginBottom:14 }}>
    <div style={{ fontWeight:800, fontSize:14, marginBottom:16, display:'flex', alignItems:'center', gap:8 }}>
      <span style={{ width:3, height:18, borderRadius:2, background:accent, display:'inline-block' }}/>
      {title}
    </div>
    {children}
  </div>;
}

function OverlayModal({ onClose, children, width=520 }: { onClose:()=>void; children:React.ReactNode; width?:number }) {
  return <div onClick={onClose} style={{
    position:'fixed', inset:0, background:'rgba(0,0,0,0.88)',
    display:'flex', alignItems:'center', justifyContent:'center',
    zIndex:600, backdropFilter:'blur(10px)',
  }}>
    <div onClick={e=>e.stopPropagation()} style={{
      background:C.surf, border:`1px solid ${C.b1}`,
      borderRadius:14, padding:28, width, maxWidth:'95vw',
      maxHeight:'90vh', overflowY:'auto',
      boxShadow:'0 40px 100px rgba(0,0,0,0.9)',
      animation:'fadeUp .2s ease forwards',
    }}>
      {children}
    </div>
  </div>;
}

function Toast({ msg, type, onDone }: { msg:string; type:string; onDone:()=>void }) {
  useEffect(() => { const t = setTimeout(onDone, 3500); return () => clearTimeout(t); }, []);
  const col = type==='err' ? C.red : type==='warn' ? C.yellow : type==='info' ? C.blue : C.green;
  return <div style={{
    position:'fixed', bottom:24, left:'50%', transform:'translateX(-50%)',
    background:C.surf, border:`1px solid ${col}44`,
    borderRadius:10, padding:'12px 22px', zIndex:1000,
    animation:'toastIn .25s ease forwards',
    display:'flex', alignItems:'center', gap:12, minWidth:260, maxWidth:500,
    boxShadow:'0 12px 40px rgba(0,0,0,.7)',
  }}>
    <span>{type==='err'?'❌':type==='warn'?'⚠️':type==='info'?'ℹ️':'✅'}</span>
    <span style={{ fontSize:13, fontWeight:600, color:C.text, flex:1 }}>{msg}</span>
    <button onClick={onDone} style={{ background:'none', border:'none', color:C.muted, cursor:'pointer', fontSize:18 }}>×</button>
  </div>;
}

// ─── DASHBOARD ────────────────────────────────────────────
function DashboardTab({ leads, replies, sentCount }: { leads:Lead[]; replies:Reply[]; sentCount:number }) {
  const counts = useMemo(() =>
    leads.reduce<Record<string,number>>((a,l)=>({...a,[l.status]:(a[l.status]||0)+1}),{})
  ,[leads]);
  const replyRate = sentCount > 0 ? Math.round(replies.length/sentCount*100) : 0;

  const recent = useMemo(() => [
    ...leads.filter(l=>l.lastSentAt).sort((a,b)=>
      new Date(b.lastSentAt!).getTime()-new Date(a.lastSentAt!).getTime()
    ).slice(0,5).map(l=>({type:'sent' as const, name:l.business_name,
      industry:l.industry, city:l.city, status:l.status, time:l.lastSentAt!, snippet:''})),
    ...replies.slice(0,5).map(r=>({type:'reply' as const,
      name:r.leadName||r.senderEmail, industry:'', city:'',
      status:'replied', time:r.date, snippet:r.snippet})),
  ].sort((a,b)=>new Date(b.time).getTime()-new Date(a.time).getTime()).slice(0,8)
  ,[leads,replies]);

  return <div className="fade-up">
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-end',marginBottom:24}}>
      <div>
        <h1 style={{margin:'0 0 4px',fontSize:22,fontWeight:900,letterSpacing:'-.03em'}}>Live Dashboard</h1>
        <p style={{color:C.muted,fontSize:13}}>Real-time outreach activity</p>
      </div>
      <div style={{display:'flex',gap:10,alignItems:'center'}}>
        <div style={{display:'inline-flex',alignItems:'center',gap:5,
          background:'rgba(0,200,130,.1)',border:'1px solid rgba(0,200,130,.3)',
          color:C.green,padding:'3px 10px',borderRadius:20,
          fontSize:11,fontWeight:700,fontFamily:"'IBM Plex Mono',monospace"}}>
          <span className="status-dot live" style={{background:C.green}}/>LIVE
        </div>
        <span style={{fontSize:11,color:C.muted}}>{new Date().toLocaleTimeString()}</span>
      </div>
    </div>

    {/* KPIs */}
    <div style={{display:'grid',gridTemplateColumns:'repeat(4,1fr)',gap:12,marginBottom:20}}>
      {[
        {l:'Total Leads',  v:leads.length,        i:'👥', c:C.blue,   s:`${counts.new||0} new`},
        {l:'Emails Sent',  v:sentCount,            i:'📤', c:C.text,   s:'all time'},
        {l:'Replies',      v:replies.length,       i:'💬', c:C.green,  s:`${replyRate}% rate`},
        {l:'Converted',    v:counts.converted||0,  i:'🎯', c:C.purple, s:`${counts.replied||0} replied`},
      ].map((k,i)=>(
        <div key={i} className="card stat-card" style={{padding:'20px 22px',display:'flex',flexDirection:'column',gap:8}}>
          <div style={{display:'flex',justifyContent:'space-between'}}>
            <span style={{fontSize:11,color:C.muted,fontWeight:700,textTransform:'uppercase',letterSpacing:'.1em'}}>{k.l}</span>
            <span style={{fontSize:18,opacity:.8}}>{k.i}</span>
          </div>
          <div style={{fontSize:34,fontWeight:900,color:k.c,lineHeight:1,
            fontFamily:"'IBM Plex Mono',monospace",letterSpacing:'-.03em'}}>{k.v}</div>
          <span style={{fontSize:11,color:C.muted}}>{k.s}</span>
        </div>
      ))}
    </div>

    <div style={{display:'grid',gridTemplateColumns:'5fr 4fr',gap:14,marginBottom:14}}>
      {/* Pipeline */}
      <div className="card" style={{padding:22}}>
        <div style={{fontWeight:800,fontSize:14,marginBottom:20}}>Lead Pipeline</div>
        {[
          {l:'Total Leads',v:leads.length,  c:C.blue},
          {l:'Emails Sent',v:sentCount,     c:C.text},
          {l:'Replied',    v:replies.length,c:C.green},
          {l:'Converted',  v:counts.converted||0,c:C.purple},
        ].map((r,i)=>(
          <div key={i} style={{marginBottom:14}}>
            <div style={{display:'flex',justifyContent:'space-between',fontSize:12,marginBottom:5}}>
              <span style={{color:C.muted,fontWeight:600}}>{r.l}</span>
              <span style={{color:r.c,fontWeight:800,fontFamily:"'IBM Plex Mono',monospace"}}>{r.v}</span>
            </div>
            <div className="progress-bar">
              <div className="progress-fill" style={{
                width:`${leads.length?Math.min(100,Math.round(r.v/leads.length*100)):0}%`,
                background:r.c, boxShadow:`0 0 8px ${r.c}55`,
              }}/>
            </div>
          </div>
        ))}
      </div>
      {/* Recent Replies */}
      <div className="card" style={{padding:22}}>
        <div style={{fontWeight:800,fontSize:14,marginBottom:16,display:'flex',justifyContent:'space-between',alignItems:'center'}}>
          Recent Replies
          {replies.length>0 && <span className="chip" style={{background:'rgba(0,200,130,.1)',
            color:C.green,border:'1px solid rgba(0,200,130,.2)'}}>{replies.length}</span>}
        </div>
        {replies.length===0
          ? <div style={{textAlign:'center',color:C.muted,padding:'30px 0',fontSize:13}}>
              <div style={{fontSize:28,marginBottom:8,opacity:.4}}>📭</div>
              No replies yet<br/><span style={{fontSize:11}}>Connect Gmail in Settings</span>
            </div>
          : replies.slice(0,5).map((r,i)=>(
            <div key={i} style={{padding:'9px 0',borderBottom:i<4?`1px solid ${C.b1}33`:'none'}}>
              <div style={{display:'flex',justifyContent:'space-between',marginBottom:3}}>
                <span style={{fontWeight:700,fontSize:12}}>{r.leadName||r.senderEmail}</span>
                <span style={{fontSize:10,color:C.muted,fontFamily:"'IBM Plex Mono',monospace"}}>
                  {r.date?new Date(r.date).toLocaleDateString():''}
                </span>
              </div>
              <div style={{fontSize:11,color:C.muted,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{r.snippet}</div>
            </div>
          ))
        }
      </div>
    </div>

    {/* Activity feed */}
    <div className="card" style={{padding:22}}>
      <div style={{fontWeight:800,fontSize:14,marginBottom:16}}>Activity Feed</div>
      {recent.length===0
        ? <div style={{textAlign:'center',color:C.muted,padding:'20px 0',fontSize:13}}>
            No activity yet — send your first campaign
          </div>
        : recent.map((a,i)=>(
          <div key={i} style={{display:'flex',alignItems:'center',gap:12,padding:'9px 0',
            borderBottom:i<recent.length-1?`1px solid ${C.b1}22`:'none'}}>
            <div style={{width:32,height:32,borderRadius:8,background:C.b1,
              display:'flex',alignItems:'center',justifyContent:'center',fontSize:15,flexShrink:0}}>
              {a.type==='reply'?'💬':(IND[a.industry]||'🏢')}
            </div>
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontWeight:700,fontSize:13,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>
                {a.name}
                {a.type==='reply'&&<span style={{color:C.green,marginLeft:8,fontSize:11,fontWeight:600}}>replied</span>}
              </div>
              {a.snippet&&<div style={{fontSize:11,color:C.muted,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{a.snippet}</div>}
              {a.city&&<div style={{fontSize:11,color:C.muted}}>{a.city}</div>}
            </div>
            <Badge status={a.status} small/>
            <div style={{fontSize:10,color:C.dim,fontFamily:"'IBM Plex Mono',monospace",flexShrink:0}}>
              {a.time?new Date(a.time).toLocaleDateString():''}
            </div>
          </div>
        ))
      }
    </div>
  </div>;
}

// ─── LEADS TAB ────────────────────────────────────────────
function LeadsTab({ leads, replies, onAdd, onEdit, onDelete, onSendOne, bulkRunning, bulkDone, bulkTotal, onSendAll }: {
  leads:Lead[]; replies:Reply[];
  onAdd:(l:Lead)=>void; onEdit:(l:Lead)=>void; onDelete:(id:number)=>void;
  onSendOne:(l:Lead)=>void; bulkRunning:boolean; bulkDone:number; bulkTotal:number; onSendAll:()=>void;
}) {
  const [search, setSearch] = useState('');
  const [statusF, setStatusF] = useState('');
  const [indF, setIndF] = useState('');
  const [editLead, setEditLead] = useState<Lead|null|'new'>(null);
  const [confirmDel, setConfirmDel] = useState<Lead|null>(null);

  const repliedIds = useMemo(()=>new Set(replies.map(r=>r.leadId).filter(Boolean)),[replies]);

  const filtered = useMemo(()=>leads.filter(l=>{
    if(statusF && l.status!==statusF) return false;
    if(indF && l.industry!==indF) return false;
    if(search){const q=search.toLowerCase();
      if(!l.business_name.toLowerCase().includes(q)&&
         !(l.contact_email||'').toLowerCase().includes(q)&&
         !(l.city||'').toLowerCase().includes(q)) return false;}
    return true;
  }),[leads,statusF,indF,search]);

  const counts = useMemo(()=>leads.reduce<Record<string,number>>((a,l)=>({...a,[l.status]:(a[l.status]||0)+1}),{}),[leads]);

  const IS = {background:C.card,border:`1px solid ${C.b2}`,borderRadius:8,
    padding:'10px 14px',color:C.text,fontSize:13,outline:'none',width:'100%',
    fontFamily:"'Outfit',sans-serif"};

  function LeadForm({ lead }: { lead:Lead|null }) {
    const blank = {id:0,business_name:'',industry:'Restaurant',country:'',city:'',
      website_url:'',contact_email:'',website_problem:'Missing SSL (HTTP)',
      problem_detail:'',status:'new',region:''};
    const [f,setF] = useState<Lead>(lead?{...lead}:{...blank});
    const [saving,setSaving]=useState(false);
    const upd=(k:keyof Lead,v:string)=>setF(x=>({...x,[k]:v}));
    const save=async()=>{
      if(!f.business_name.trim()||!f.contact_email.trim())return;
      setSaving(true);
      await new Promise(r=>setTimeout(r,300));
      onAdd({...f,id:lead?.id||Date.now()});
      setSaving(false);
      setEditLead(null);
    };
    return <OverlayModal onClose={()=>setEditLead(null)} width={560}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:22}}>
        <span style={{fontWeight:800,fontSize:16}}>{lead?'✏️ Edit Lead':'➕ Add Lead'}</span>
        <button onClick={()=>setEditLead(null)} style={{background:'none',border:'none',color:C.muted,fontSize:22,cursor:'pointer'}}>×</button>
      </div>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:14}}>
        <div style={{gridColumn:'span 2'}}><Field label="Business Name" req><input value={f.business_name} onChange={e=>upd('business_name',e.target.value)} className="input-field" placeholder="Mario's Restaurant"/></Field></div>
        <div style={{gridColumn:'span 2'}}><Field label="Contact Email" req><input type="email" value={f.contact_email} onChange={e=>upd('contact_email',e.target.value)} className="input-field" placeholder="info@business.com"/></Field></div>
        <Field label="Industry"><select value={f.industry} onChange={e=>upd('industry',e.target.value)} style={IS}>{INDUSTRIES.map(o=><option key={o}>{o}</option>)}</select></Field>
        <Field label="Country"><input value={f.country} onChange={e=>upd('country',e.target.value)} className="input-field" placeholder="Italy"/></Field>
        <Field label="City"><input value={f.city} onChange={e=>upd('city',e.target.value)} className="input-field" placeholder="Rome"/></Field>
        <Field label="Website URL"><input value={f.website_url} onChange={e=>upd('website_url',e.target.value)} className="input-field" placeholder="http://example.com"/></Field>
        <div style={{gridColumn:'span 2'}}><Field label="Website Problem"><select value={f.website_problem} onChange={e=>upd('website_problem',e.target.value)} style={IS}>{PROBLEMS.map(o=><option key={o}>{o}</option>)}</select></Field></div>
        <div style={{gridColumn:'span 2'}}><Field label="Problem Detail"><textarea value={f.problem_detail} onChange={e=>upd('problem_detail',e.target.value)} rows={3} className="input-field" style={{resize:'vertical'}} placeholder="Describe the issue..."/></Field></div>
      </div>
      <div style={{display:'flex',gap:10,marginTop:22,justifyContent:'flex-end'}}>
        <button onClick={()=>setEditLead(null)} className="btn btn-ghost">Cancel</button>
        <button onClick={save} disabled={!f.business_name||!f.contact_email||saving}
          className="btn btn-primary" style={{minWidth:110}}>
          {saving?<><Spin size={12} color="#000"/> Saving…</>:'Save Lead'}
        </button>
      </div>
    </OverlayModal>;
  }

  return <div className="fade-up">
    {(editLead==='new'||editLead)&&editLead!=='new'&&<LeadForm lead={editLead as Lead}/>}
    {editLead==='new'&&<LeadForm lead={null}/>}
    {confirmDel&&(
      <OverlayModal onClose={()=>setConfirmDel(null)} width={380}>
        <div style={{textAlign:'center',padding:'10px 0'}}>
          <div style={{fontSize:40,marginBottom:12}}>🗑️</div>
          <div style={{fontWeight:800,fontSize:16,marginBottom:6}}>Remove Lead?</div>
          <div style={{color:C.muted,fontSize:13,marginBottom:22}}>{confirmDel.business_name}</div>
          <div style={{display:'flex',gap:10,justifyContent:'center'}}>
            <button onClick={()=>setConfirmDel(null)} className="btn btn-ghost">Cancel</button>
            <button onClick={()=>{onDelete(confirmDel.id);setConfirmDel(null);}}
              className="btn" style={{background:C.red,color:'#fff',border:'none',borderRadius:8,padding:'10px 20px',fontWeight:700}}>Delete</button>
          </div>
        </div>
      </OverlayModal>
    )}

    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:20}}>
      <div>
        <h1 style={{margin:'0 0 4px',fontSize:22,fontWeight:900,letterSpacing:'-.03em'}}>Leads</h1>
        <p style={{color:C.muted,fontSize:13}}>{filtered.length} of {leads.length} businesses</p>
      </div>
      <div style={{display:'flex',gap:8}}>
        <button onClick={()=>setEditLead('new')} className="btn btn-ghost">+ Add Lead</button>
        <button onClick={onSendAll} disabled={bulkRunning} className="btn btn-primary"
          style={{background:bulkRunning?C.dim:C.green}}>
          {bulkRunning?<><Spin size={12} color="#000"/> {bulkDone}/{bulkTotal}</>:'🚀 Send All (AI)'}
        </button>
      </div>
    </div>

    {/* Status filters */}
    <div style={{display:'flex',gap:6,marginBottom:14,flexWrap:'wrap'}}>
      {[{v:'',l:'All'},...Object.entries(STATUS).map(([v,m])=>({v,l:m.label}))].map(f=>(
        <button key={f.v} onClick={()=>setStatusF(f.v)} style={{
          padding:'5px 13px',borderRadius:20,cursor:'pointer',fontSize:12,border:'none',
          background:statusF===f.v?'rgba(0,200,130,.15)':'transparent',
          color:statusF===f.v?C.green:C.muted,
          outline:`1px solid ${statusF===f.v?C.green:C.b1}`,
          fontWeight:statusF===f.v?700:400,transition:'all .12s',
        }}>{f.l} ({f.v?counts[f.v]||0:leads.length})</button>
      ))}
    </div>

    <div style={{display:'flex',gap:10,marginBottom:14}}>
      <input value={search} onChange={e=>setSearch(e.target.value)}
        placeholder="🔍  Search name, email, city…" className="input-field" style={{flex:1}}/>
      <select value={indF} onChange={e=>setIndF(e.target.value)} className="input-field" style={{width:180,background:C.card,border:`1px solid ${C.b2}`}}>
        <option value="">All Industries</option>
        {INDUSTRIES.map(o=><option key={o}>{o}</option>)}
      </select>
    </div>

    <div className="card" style={{overflow:'hidden'}}>
      <div style={{overflowX:'auto'}}>
        <table style={{width:'100%',borderCollapse:'collapse',minWidth:860}}>
          <thead>
            <tr style={{background:C.card,borderBottom:`1px solid ${C.b1}`}}>
              {['Business','Industry','Location','Problem','Email','Status',''].map((h,i)=>(
                <th key={i} style={{padding:'10px 14px',textAlign:'left',color:C.muted,
                  fontSize:10,textTransform:'uppercase',letterSpacing:'.08em',fontWeight:700}}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map(l=>(
              <tr key={l.id} className="trow" style={{borderBottom:`1px solid ${C.b1}22`}}>
                <td style={{padding:'11px 14px',fontWeight:700,fontSize:13}}>
                  <div style={{display:'flex',alignItems:'center',gap:7}}>
                    {repliedIds.has(l.id)&&<span className="status-dot live" style={{background:C.green}}/>}
                    {l.business_name}
                  </div>
                </td>
                <td style={{padding:'11px 14px',color:C.muted,fontSize:12}}>{IND[l.industry]||'🏢'} {l.industry}</td>
                <td style={{padding:'11px 14px',color:C.muted,fontSize:12}}>{l.city}{l.city&&','} {l.country}</td>
                <td style={{padding:'11px 14px',fontSize:11,color:C.muted}}>{PROB_ICON[l.website_problem]||'⚠️'} {l.website_problem}</td>
                <td style={{padding:'11px 14px',fontSize:11,fontFamily:"'IBM Plex Mono',monospace",
                  color:C.blue,maxWidth:180,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>
                  {l.contact_email||<span style={{color:C.dim,fontFamily:'inherit'}}>—</span>}
                </td>
                <td style={{padding:'11px 14px'}}><Badge status={l.status} small/></td>
                <td style={{padding:'11px 14px'}}>
                  <div style={{display:'flex',gap:4}}>
                    <button onClick={()=>onSendOne(l)} disabled={!l.contact_email||bulkRunning}
                      className="btn btn-sm" title="AI-write & send"
                      style={{color:C.green,border:`1px solid ${C.green}44`,background:'transparent',fontSize:12}}>✉️</button>
                    <button onClick={()=>setEditLead({...l})}
                      className="btn btn-sm" style={{color:C.muted,border:`1px solid ${C.b2}`,background:'transparent',fontSize:12}}>✏️</button>
                    <button onClick={()=>setConfirmDel(l)}
                      className="btn btn-sm" style={{color:C.red,border:`1px solid ${C.red}44`,background:'transparent',fontSize:12}}>🗑</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {filtered.length===0&&(
          <div style={{padding:'50px 0',textAlign:'center',color:C.muted}}>
            <div style={{fontSize:32,marginBottom:10,opacity:.4}}>🔍</div>
            <div style={{fontWeight:700}}>No leads match</div>
          </div>
        )}
      </div>
    </div>
  </div>;
}

// ─── COMPOSE TAB ──────────────────────────────────────────
function ComposeTab({ leads, cfg, onSendAll, bulkRunning, bulkDone, bulkTotal, bulkCurrent, bulkAI }:{
  leads:Lead[]; cfg:Cfg; onSendAll:()=>void;
  bulkRunning:boolean; bulkDone:number; bulkTotal:number; bulkCurrent:string; bulkAI:boolean;
}) {
  const [testLead, setTestLead] = useState<Lead|null>(null);
  const [testBody, setTestBody] = useState('');
  const [testSubj, setTestSubj] = useState('');
  const [gen,      setGen]      = useState(false);
  const [prevOpen, setPrevOpen] = useState(false);
  const [sending,  setSending]  = useState(false);
  const [err,      setErr]      = useState('');

  const newLeads = leads.filter(l=>l.status==='new'&&l.contact_email);
  const ready    = !!(cfg.geminiKey&&cfg.ejsServiceId&&cfg.ejsPublicKey&&cfg.ejsTemplateId);

  const generate = async() => {
    if(!testLead||!cfg.geminiKey){setErr('Add your Gemini API key in Settings first');return;}
    setErr('');setGen(true);
    try {
      const [b,s] = await Promise.all([aiEmail(testLead,cfg),aiSubject(testLead,cfg)]);
      setTestBody(b);setTestSubj(s);
    } catch(e:any){setErr('AI error: '+e.message);}
    setGen(false);
  };

  const doSend = async() => {
    if(!testLead||!testBody)return;
    setErr('');setSending(true);
    try {
      await sendEmail(testLead,testBody,testSubj,cfg);
      setPrevOpen(false);setTestBody('');setTestSubj('');
      setTestLead(null);
    } catch(e:any){setErr('Send error: '+e.message);}
    setSending(false);
  };

  return <div className="fade-up" style={{maxWidth:700}}>
    {prevOpen&&testBody&&testLead&&(
      <OverlayModal onClose={()=>setPrevOpen(false)} width={620}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:18}}>
          <span style={{fontWeight:800,fontSize:16}}>📧 Email Preview</span>
          <button onClick={()=>setPrevOpen(false)} style={{background:'none',border:'none',color:C.muted,fontSize:22,cursor:'pointer'}}>×</button>
        </div>
        <div style={{background:C.card,borderRadius:8,padding:14,marginBottom:14,border:`1px solid ${C.b1}`,display:'flex',flexDirection:'column',gap:7}}>
          {[['To',testLead.contact_email],['Subject',testSubj],['From',`Robel Gudissa <${SENDER}>`]].map(([k,v])=>(
            <div key={k} style={{fontSize:12,display:'flex',gap:8}}>
              <span style={{color:C.muted,fontWeight:700,minWidth:60}}>{k}:</span>
              <span style={{color:k==='To'?C.blue:C.text,fontFamily:k==='To'?"'IBM Plex Mono',monospace":'inherit'}}>{v}</span>
            </div>
          ))}
        </div>
        <div style={{background:'#fff',borderRadius:8,padding:'22px 26px',color:'#1a1a1a',
          fontSize:13,lineHeight:1.9,fontFamily:'Georgia,serif',
          border:`1px solid ${C.b1}`,maxHeight:340,overflowY:'auto',whiteSpace:'pre-wrap'}}>
          {testBody}
        </div>
        {err&&<div style={{marginTop:10,color:C.red,fontSize:12,fontWeight:600}}>❌ {err}</div>}
        <div style={{display:'flex',gap:10,marginTop:16,justifyContent:'flex-end'}}>
          <button onClick={()=>setPrevOpen(false)} className="btn btn-ghost">Close</button>
          <button onClick={doSend} disabled={sending} className="btn btn-primary" style={{minWidth:130}}>
            {sending?<><Spin size={12} color="#000"/> Sending…</>:'✉️ Send Now'}
          </button>
        </div>
      </OverlayModal>
    )}

    <h1 style={{margin:'0 0 4px',fontSize:22,fontWeight:900,letterSpacing:'-.03em'}}>Compose & Send</h1>
    <p style={{color:C.muted,fontSize:13,marginBottom:24}}>Gemini writes a unique email for each business</p>

    {!ready&&(
      <div style={{background:'rgba(255,182,39,.08)',border:'1px solid rgba(255,182,39,.3)',
        borderRadius:10,padding:'14px 18px',marginBottom:20,fontSize:13,color:C.yellow,fontWeight:600}}>
        ⚠️ Go to Settings and fill in: Gemini API Key + EmailJS Service ID, Template ID, Public Key
      </div>
    )}

    {/* Bulk card */}
    <div className="card" style={{padding:24,marginBottom:16,border:`1px solid ${C.green}33`}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:16}}>
        <div>
          <div style={{fontWeight:800,fontSize:16,marginBottom:4}}>🚀 Bulk AI Campaign</div>
          <div style={{color:C.muted,fontSize:13}}>
            Gemini writes a personalized email per lead → sends via EmailJS
          </div>
        </div>
        <div style={{textAlign:'right'}}>
          <div style={{fontSize:28,fontWeight:900,color:C.green,fontFamily:"'IBM Plex Mono',monospace"}}>{newLeads.length}</div>
          <div style={{fontSize:11,color:C.muted}}>new leads ready</div>
        </div>
      </div>

      {bulkRunning&&(
        <div style={{background:C.card,borderRadius:8,padding:'12px 16px',marginBottom:16,border:`1px solid ${C.b1}`}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:8}}>
            <div style={{display:'flex',alignItems:'center',gap:8}}>
              <Spin size={14}/>
              <span style={{fontWeight:700,fontSize:13}}>
                {bulkAI?'Gemini writing…':'Sending…'} — {bulkCurrent}
              </span>
              {bulkAI&&<span className="ai-dots"><span/><span/><span/></span>}
            </div>
            <span style={{color:C.green,fontWeight:800,fontFamily:"'IBM Plex Mono',monospace"}}>
              {bulkDone}/{bulkTotal}
            </span>
          </div>
          <div className="progress-bar">
            <div className="progress-fill" style={{width:`${bulkTotal?Math.round(bulkDone/bulkTotal*100):0}%`}}/>
          </div>
        </div>
      )}

      <button onClick={onSendAll} disabled={!ready||bulkRunning||newLeads.length===0}
        className="btn btn-primary" style={{padding:'12px 28px',fontSize:14,
          background:(!ready||bulkRunning||newLeads.length===0)?C.dim:C.green}}>
        {bulkRunning
          ?<><Spin size={14} color="#000"/> Sending {bulkDone}/{bulkTotal}…</>
          :`🚀 Start Campaign → ${newLeads.length} emails`}
      </button>
    </div>

    {/* Single test */}
    <div className="card" style={{padding:24}}>
      <div style={{fontWeight:800,fontSize:15,marginBottom:4}}>🧪 Test Single Email</div>
      <div style={{color:C.muted,fontSize:13,marginBottom:18}}>Generate + preview + send one email</div>
      <Field label="Select Lead">
        <select value={testLead?.id||''} onChange={e=>{const l=leads.find(x=>x.id==Number(e.target.value));setTestLead(l||null);setTestBody('');setTestSubj('');}}
          className="input-field" style={{background:C.card,border:`1px solid ${C.b2}`}}>
          <option value="">— pick a lead —</option>
          {leads.filter(l=>l.contact_email).map(l=>(
            <option key={l.id} value={l.id}>{l.business_name} ({l.contact_email})</option>
          ))}
        </select>
      </Field>
      {err&&!prevOpen&&<div style={{marginTop:10,color:C.red,fontSize:12,fontWeight:600}}>❌ {err}</div>}
      {testBody&&(
        <div style={{marginTop:14}}>
          <div style={{fontSize:11,color:C.green,fontWeight:700,marginBottom:6}}>✦ Generated — Subject: {testSubj}</div>
          <div style={{background:C.card,borderRadius:8,padding:'12px 14px',fontSize:12,
            color:C.muted,lineHeight:1.8,whiteSpace:'pre-wrap',border:`1px solid ${C.b1}`,
            maxHeight:200,overflowY:'auto'}}>{testBody}</div>
        </div>
      )}
      <div style={{display:'flex',gap:10,marginTop:16}}>
        <button onClick={generate} disabled={!testLead||!cfg.geminiKey||gen}
          className="btn" style={{background:C.purple,color:'#fff',borderRadius:8,
            padding:'10px 20px',fontSize:13,fontWeight:700,border:'none',opacity:(!testLead||!cfg.geminiKey)?0.4:1}}>
          {gen?<><Spin size={12} color="#fff"/> Generating…</>:'✨ Generate Email'}
        </button>
        {testBody&&(
          <button onClick={()=>setPrevOpen(true)} className="btn btn-primary">
            👁 Preview & Send
          </button>
        )}
      </div>
    </div>
  </div>;
}

// ─── REPLIES TAB ──────────────────────────────────────────
function RepliesTab({ replies, gmailConnected, onRefresh, refreshing }:{
  replies:Reply[]; gmailConnected:boolean; onRefresh:()=>void; refreshing:boolean;
}) {
  return <div className="fade-up">
    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:24}}>
      <div>
        <h1 style={{margin:'0 0 4px',fontSize:22,fontWeight:900,letterSpacing:'-.03em'}}>Replies</h1>
        <p style={{color:C.muted,fontSize:13}}>{replies.length} replies · polls every 3 min</p>
      </div>
      <div style={{display:'flex',gap:10,alignItems:'center'}}>
        {!gmailConnected&&(
          <div style={{fontSize:12,color:C.yellow,padding:'7px 14px',
            background:'rgba(255,182,39,.1)',border:'1px solid rgba(255,182,39,.2)',
            borderRadius:8,fontWeight:600}}>⚠️ Connect Gmail in Settings</div>
        )}
        <button onClick={onRefresh} disabled={!gmailConnected||refreshing}
          className="btn btn-ghost" style={{gap:8}}>
          {refreshing?<Spin size={12}/>:'🔄'} Refresh
        </button>
      </div>
    </div>
    {replies.length===0
      ? <div className="card" style={{padding:'60px 0',textAlign:'center'}}>
          <div style={{fontSize:48,marginBottom:16,opacity:.3}}>📭</div>
          <div style={{fontWeight:800,fontSize:16,marginBottom:6}}>No Replies Yet</div>
          <div style={{color:C.muted,fontSize:13,maxWidth:360,margin:'0 auto'}}>
            {gmailConnected
              ?'Checking your Gmail every 3 minutes automatically.'
              :'Connect your Gmail in Settings to start tracking replies in real time.'}
          </div>
        </div>
      : <div style={{display:'flex',flexDirection:'column',gap:10}}>
          {replies.map((r,i)=>(
            <div key={r.id||i} className="card" style={{padding:'18px 22px',borderLeft:`3px solid ${C.green}`}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:10}}>
                <div>
                  <div style={{fontWeight:800,fontSize:15,marginBottom:4}}>
                    {r.leadName||r.senderEmail}
                    {r.leadId&&<span style={{marginLeft:10,fontSize:11,color:C.green,
                      background:'rgba(0,200,130,.1)',padding:'2px 8px',borderRadius:10,fontWeight:700}}>matched</span>}
                  </div>
                  <div style={{fontSize:12,color:C.muted,fontFamily:"'IBM Plex Mono',monospace"}}>{r.from}</div>
                </div>
                <div style={{textAlign:'right',flexShrink:0}}>
                  <div style={{fontSize:11,color:C.muted,fontFamily:"'IBM Plex Mono',monospace"}}>
                    {r.date?new Date(r.date).toLocaleString():''}
                  </div>
                  {r.leadId&&<div style={{marginTop:4}}><Badge status="replied" small/></div>}
                </div>
              </div>
              <div style={{fontWeight:700,fontSize:13,marginBottom:8}}>{r.subject}</div>
              <div style={{fontSize:13,color:C.muted,lineHeight:1.6,background:C.card,
                borderRadius:7,padding:'10px 14px',border:`1px solid ${C.b1}`}}>{r.snippet}</div>
            </div>
          ))}
        </div>
    }
  </div>;
}

// ─── SETTINGS TAB ─────────────────────────────────────────
function SettingsTab({ cfg, onSave, onGmailConnect, gmailConnected, onGoSend }:{
  cfg:Cfg; onSave:(c:Cfg)=>void; onGmailConnect:(id:string)=>void;
  gmailConnected:boolean; onGoSend:()=>void;
}) {
  const [f, setF] = useState<Cfg>({...cfg});
  const upd=(k:keyof Cfg,v:string)=>setF(x=>({...x,[k]:v}));
  const ready=!!(f.geminiKey&&f.ejsServiceId&&f.ejsTemplateId&&f.ejsPublicKey&&f.portfolioUrl);

  const Chip=({ok,label}:{ok:boolean;label:string})=>(
    <div style={{display:'flex',alignItems:'center',gap:6,padding:'6px 12px',
      background:ok?'rgba(0,200,130,.08)':'rgba(255,77,77,.08)',
      border:`1px solid ${ok?C.green:C.red}33`,borderRadius:8,fontSize:12,fontWeight:600}}>
      <span style={{color:ok?C.green:C.red}}>{ok?'✓':'✗'}</span>
      <span style={{color:ok?C.text:C.muted}}>{label}</span>
    </div>
  );

  return <div className="fade-up" style={{maxWidth:680}}>
    <div style={{marginBottom:24}}>
      <h1 style={{margin:'0 0 4px',fontSize:22,fontWeight:900,letterSpacing:'-.03em'}}>Settings</h1>
      <p style={{color:C.muted,fontSize:13}}>Configure your API keys and sender identity</p>
    </div>

    <div style={{display:'flex',flexWrap:'wrap',gap:8,marginBottom:22}}>
      <Chip ok={!!f.geminiKey}      label="Gemini API Key"/>
      <Chip ok={!!f.ejsPublicKey}   label="EmailJS"/>
      <Chip ok={!!f.portfolioUrl}   label="Portfolio URL"/>
      <Chip ok={gmailConnected}     label="Gmail Tracking"/>
      <Chip ok={ready}              label="Ready to Send"/>
    </div>

    {/* Identity */}
    <SettingSection title="👤 Your Identity" accent={C.green}>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:14}}>
        <Field label="Your Name"><input value={f.yourName} onChange={e=>upd('yourName',e.target.value)} className="input-field" placeholder="Robel Gudissa"/></Field>
        <Field label="Your Title"><input value={f.yourTitle} onChange={e=>upd('yourTitle',e.target.value)} className="input-field" placeholder="Web Design Consultant"/></Field>
        <Field label="Sender Email (fixed)"><input value={SENDER} disabled className="input-field" style={{opacity:.5}}/></Field>
        <div style={{gridColumn:'span 1'}}/>
        <div style={{gridColumn:'span 2'}}>
          <Field label="🌐 Portfolio URL" req>
            <input type="url" value={f.portfolioUrl} onChange={e=>upd('portfolioUrl',e.target.value)}
              className="input-field" placeholder="https://robelgudissa.com"
              style={{borderColor:f.portfolioUrl?C.green:C.b2}}/>
          </Field>
          {f.portfolioUrl&&<div style={{marginTop:5,fontSize:11,color:C.green}}>✓ Will appear in every email</div>}
        </div>
      </div>
    </SettingSection>

    {/* Gemini */}
    <SettingSection title="✨ Google Gemini AI" accent={C.purple}>
      <div style={{background:`${C.purple}08`,border:`1px solid ${C.purple}22`,
        borderRadius:8,padding:'12px 14px',marginBottom:14,fontSize:12,color:C.muted,lineHeight:1.8}}>
        Gemini writes a unique email per business. <strong style={{color:C.purple}}>Free tier: 20 requests/minute.</strong><br/>
        This app combines subject + body into <strong style={{color:C.text}}>1 call per lead</strong> to stay under limits.
        If you hit the quota, it <strong style={{color:C.text}}>automatically retries</strong> after the exact wait time Gemini specifies.<br/>
        Get key → <a href="https://aistudio.google.com/app/apikey" target="_blank" rel="noreferrer"
          style={{color:C.purple,fontWeight:700}}>aistudio.google.com/app/apikey</a>
        &nbsp;→ Sign in with Google → Create API Key → paste below
      </div>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:14}}>
        <div style={{gridColumn:'span 2'}}>
          <Field label="Gemini API Key" req>
            <input type="password" value={f.geminiKey} onChange={e=>upd('geminiKey',e.target.value)}
              className="input-field" placeholder="AIzaSy-xxxxxxxxxxxxxxxxxxxxxxxx"
              style={{borderColor:f.geminiKey?C.green:C.b2}}/>
          </Field>
          {f.geminiKey&&<div style={{marginTop:5,fontSize:11,color:C.green}}>✓ Key entered</div>}
        </div>
        <Field label="Model">
          <select value={f.geminiModel} onChange={e=>upd('geminiModel',e.target.value)}
            className="input-field" style={{background:C.card,border:`1px solid ${C.b2}`}}>
            <option value="gemini-2.5-flash">gemini-2.5-flash — Recommended (Free)</option>
            <option value="gemini-2.5-pro">gemini-2.5-pro — Best quality</option>
            <option value="gemini-2.0-flash">gemini-2.0-flash — Fast fallback</option>
          </select>
        </Field>
        <Field label="Delay Between Sends">
          <select value={f.sendDelay} onChange={e=>upd('sendDelay',e.target.value)}
            className="input-field" style={{background:C.card,border:`1px solid ${C.b2}`}}>
            <option value="5">5s — Fast</option>
            <option value="8">8s — Recommended</option>
            <option value="15">15s — Safe</option>
            <option value="30">30s — Very safe</option>
          </select>
        </Field>
      </div>
    </SettingSection>

    {/* EmailJS */}
    <SettingSection title="📧 EmailJS — Real Email Delivery" accent={C.yellow}>
      {/* CRITICAL FIX BOX */}
      <div style={{background:'rgba(255,77,77,.1)',border:`1px solid ${C.red}55`,
        borderRadius:8,padding:'14px 16px',marginBottom:14,fontSize:12,lineHeight:1.9}}>
        <div style={{fontWeight:800,color:C.red,marginBottom:6,fontSize:13}}>
          ⚠️ IMPORTANT — Why emails send to yourself instead of the business:
        </div>
        <div style={{color:C.text}}>
          In your EmailJS template editor, the <strong>"To Email"</strong> field must be set to{' '}
          <code style={{background:C.card,color:C.green,padding:'2px 6px',borderRadius:3,fontSize:12}}>{'{{to_email}}'}</code>
          {' '}— NOT your own email address.<br/><br/>
          Go to <a href="https://dashboard.emailjs.com/admin/templates" target="_blank" rel="noreferrer"
            style={{color:C.yellow,fontWeight:700}}>emailjs.com → Email Templates → Edit Template</a>
          {' '}→ find the <strong>"To Email"</strong> field at the top → change it to{' '}
          <code style={{background:C.card,color:C.green,padding:'2px 6px',borderRadius:3,fontSize:12}}>{'{{to_email}}'}</code>
          {' '}→ Save.
        </div>
      </div>
      <div style={{background:`${C.yellow}08`,border:`1px solid ${C.yellow}22`,
        borderRadius:8,padding:'12px 14px',marginBottom:14,fontSize:12,color:C.muted,lineHeight:1.8}}>
        <strong style={{color:C.yellow}}>Free: 200 emails/month.</strong> →{' '}
        <a href="https://emailjs.com" target="_blank" rel="noreferrer" style={{color:C.yellow,fontWeight:700}}>emailjs.com</a>
        {' '}→ Add Email Service (Gmail) → Create Email Template<br/>
        Template body variables:{' '}
        {['{{to_email}}','{{email_body}}','{{subject}}','{{from_name}}'].map(v=>(
          <code key={v} style={{background:C.card,color:C.green,padding:'1px 5px',borderRadius:3,fontSize:11,marginRight:4}}>{v}</code>
        ))}
      </div>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:14}}>
        <Field label="Service ID" req>
          <input value={f.ejsServiceId} onChange={e=>upd('ejsServiceId',e.target.value)}
            className="input-field" placeholder="service_xxxxxxx"
            style={{borderColor:f.ejsServiceId?C.green:C.b2}}/>
        </Field>
        <Field label="Template ID" req>
          <input value={f.ejsTemplateId} onChange={e=>upd('ejsTemplateId',e.target.value)}
            className="input-field" placeholder="template_xxxxxxx"
            style={{borderColor:f.ejsTemplateId?C.green:C.b2}}/>
        </Field>
        <div style={{gridColumn:'span 2'}}>
          <Field label="Public Key" req>
            <input type="password" value={f.ejsPublicKey} onChange={e=>upd('ejsPublicKey',e.target.value)}
              className="input-field" placeholder="xxxxxxxxxxxxxxxx"
              style={{borderColor:f.ejsPublicKey?C.green:C.b2}}/>
          </Field>
        </div>
      </div>
    </SettingSection>

    {/* Gmail */}
    <SettingSection title="📬 Gmail Reply Tracking (Optional)" accent={C.blue}>
      <div style={{background:`${C.blue}08`,border:`1px solid ${C.blue}22`,
        borderRadius:8,padding:'12px 14px',marginBottom:14,fontSize:12,color:C.muted,lineHeight:1.8}}>
        Detects replies in your Gmail automatically every 3 min. →{' '}
        <a href="https://console.cloud.google.com" target="_blank" rel="noreferrer" style={{color:C.blue,fontWeight:700}}>console.cloud.google.com</a>
        {' '}→ New Project → Enable Gmail API → Credentials → OAuth 2.0 Web Client ID
        → add your Vercel URL to Authorized Origins → paste Client ID below
      </div>
      <div style={{display:'grid',gridTemplateColumns:'1fr auto',gap:12,alignItems:'flex-end'}}>
        <Field label="Google OAuth Client ID">
          <input value={f.googleClientId} onChange={e=>upd('googleClientId',e.target.value)}
            className="input-field" placeholder="xxxx.apps.googleusercontent.com"
            style={{borderColor:f.googleClientId?C.green:C.b2}}/>
        </Field>
        <button onClick={()=>{onSave(f);setTimeout(()=>onGmailConnect(f.googleClientId),400);}}
          disabled={!f.googleClientId||gmailConnected}
          className="btn" style={{padding:'10px 18px',borderRadius:8,fontSize:13,fontWeight:700,
            background:gmailConnected?'rgba(0,200,130,.1)':C.blue,
            color:gmailConnected?C.green:'#fff',
            border:gmailConnected?`1px solid ${C.green}33`:'none'}}>
          {gmailConnected?'✓ Connected':'🔗 Connect'}
        </button>
      </div>
    </SettingSection>

    <div style={{display:'flex',gap:10}}>
      <button onClick={()=>onSave(f)} className="btn btn-primary" style={{padding:'12px 28px',fontSize:14}}>
        💾 Save Settings
      </button>
      {ready&&(
        <button onClick={()=>{onSave(f);onGoSend();}}
          className="btn" style={{background:'rgba(0,200,130,.08)',border:'1px solid rgba(0,200,130,.2)',
            borderRadius:8,padding:'0 18px',fontSize:12,color:C.green,fontWeight:700}}>
          🚀 Go Launch Campaign →
        </button>
      )}
    </div>
  </div>;
}

// ─── MAIN APP ─────────────────────────────────────────────
const GMAIL_POLL = 3 * 60 * 1000;

export default function App() {
  const [tab, setTab] = useState('dashboard');

  // Toast
  const [toast, setToast]     = useState<{msg:string;type:string}|null>(null);
  const [toastKey, setToastKey]= useState(0);
  const flash = useCallback((msg:string, type='ok') => {
    setToast({msg,type}); setToastKey(k=>k+1);
  },[]);

  // Config
  const [cfg, setCfgState] = useState<Cfg>(()=>({...DEF_CFG,...ls<Partial<Cfg>>('cfg',{})}));
  const cfgRef = useRef(cfg);
  useEffect(()=>{cfgRef.current=cfg;},[cfg]);
  const saveCfg = (c:Cfg) => { setCfgState(c); lsSet('cfg',c); flash('Settings saved ✓'); };

  // Leads
  const [leads, setLeadsState] = useState<Lead[]>(()=>{
    const saved = ls<Lead[]|null>('leads',null);
    return saved ?? (INITIAL_LEADS as unknown as Lead[]);
  });
  const leadsRef = useRef(leads);
  useEffect(()=>{leadsRef.current=leads;},[leads]);
  const setLeads = (next:Lead[]) => { setLeadsState(next); lsSet('leads',next); };
  const addLead    = (l:Lead)    => setLeads([...leadsRef.current.filter(x=>x.id!==l.id),l]);
  const editLead   = (l:Lead)    => setLeads(leadsRef.current.map(x=>x.id===l.id?l:x));
  const deleteLead = (id:number) => setLeads(leadsRef.current.filter(l=>l.id!==id));

  // Replies
  const [replies, setRepliesState] = useState<Reply[]>(()=>ls<Reply[]>('replies',[]));
  const setReplies = (next:Reply[]) => { setRepliesState(next); lsSet('replies',next); };

  const sentCount = useMemo(()=>leads.filter(l=>l.status!=='new'&&l.status!=='skipped').length,[leads]);

  // Gmail
  const [gmailOk,  setGmailOk]  = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const gmailRef  = useRef(false);
  const pollTimer = useRef<ReturnType<typeof setInterval>|null>(null);

  const checkReplies = useCallback(async(showMsg=false) => {
    if(!gmailRef.current) return;
    setRefreshing(true);
    try {
      const gm = (window as any).__GmailService;
      if(!gm) return;
      const found:Reply[] = await gm.fetchReplies(leadsRef.current.filter(l=>l.status!=='new'));
      if(found.length>0){
        const existing = ls<Reply[]>('replies',[]);
        const ids = new Set(existing.map((r:Reply)=>r.id));
        const newOnes = found.filter(r=>!ids.has(r.id));
        if(newOnes.length>0){
          setReplies([...newOnes,...existing]);
          const matchIds=new Set(newOnes.map(r=>r.leadId).filter(Boolean) as number[]);
          if(matchIds.size>0)
            setLeads(leadsRef.current.map(l=>matchIds.has(l.id)?{...l,status:'replied'}:l));
          newOnes.forEach(r=>{
            if(typeof window!=='undefined'&&Notification.permission==='granted')
              new Notification(`💬 Reply from ${r.leadName||r.senderEmail}`,{body:r.snippet||r.subject});
          });
          if(showMsg) flash(`${newOnes.length} new reply!`);
        } else { if(showMsg) flash('No new replies','info'); }
      } else { if(showMsg) flash('No replies found','info'); }
    } catch(e:any){ if(showMsg) flash('Gmail check failed: '+e.message,'err'); }
    setRefreshing(false);
  },[flash]);

  useEffect(()=>{
    gmailRef.current=gmailOk;
    if(!gmailOk){if(pollTimer.current) clearInterval(pollTimer.current);return;}
    checkReplies();
    pollTimer.current=setInterval(checkReplies,GMAIL_POLL);
    return ()=>{if(pollTimer.current) clearInterval(pollTimer.current);};
  },[gmailOk]);

  const connectGmail = useCallback((clientId:string)=>{
    if(!clientId){flash('Enter Google OAuth Client ID first','warn');return;}
    const google=(window as any).google;
    if(!google?.accounts?.oauth2){flash('Google Identity Services not loaded yet — wait 2s and retry','err');return;}
    const tc=google.accounts.oauth2.initTokenClient({
      client_id:clientId,
      scope:'https://www.googleapis.com/auth/gmail.readonly',
      callback:(resp:any)=>{
        if(resp.error){flash('Gmail auth failed: '+resp.error,'err');return;}
        // Store service object
        (window as any).__GmailService={
          _token:resp.access_token,
          async fetchReplies(sentLeads:Lead[]){
            const after=Math.floor((Date.now()-30*24*60*60*1000)/1000);
            const q=encodeURIComponent(`to:${cfgRef.current.yourName?SENDER:SENDER} after:${after}`);
            const r=await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages?q=to:${encodeURIComponent(SENDER)}+after:${after}&maxResults=50`,
              {headers:{Authorization:`Bearer ${resp.access_token}`}});
            if(!r.ok)return [];
            const d=await r.json();
            if(!d.messages?.length)return [];
            const details=await Promise.allSettled(
              d.messages.slice(0,20).map((m:any)=>
                fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`,
                  {headers:{Authorization:`Bearer ${resp.access_token}`}}).then(r=>r.json())
              )
            );
            return details.filter((d:any)=>d.status==='fulfilled').map((d:any)=>{
              const msg=d.value;
              const headers=msg.payload?.headers||[];
              const from=headers.find((h:any)=>h.name==='From')?.value||'';
              const subject=headers.find((h:any)=>h.name==='Subject')?.value||'';
              const date=headers.find((h:any)=>h.name==='Date')?.value||'';
              const em=from.match(/[\w._%+\-]+@[\w.\-]+\.[a-z]{2,}/i);
              const se=em?em[0].toLowerCase():'';
              const ml=sentLeads.find(l=>l.contact_email?.toLowerCase()===se);
              return {id:msg.id,from,senderEmail:se,subject,date,
                snippet:msg.snippet||'',leadId:ml?.id??null,leadName:ml?.business_name??null};
            });
          }
        };
        setGmailOk(true);
        flash('Gmail connected! Checking for replies…');
        if(typeof window!=='undefined'&&'Notification' in window) Notification.requestPermission();
      },
    });
    tc.requestAccessToken({prompt:''});
  },[flash]);

  // Bulk send
  const [bulkRunning, setBulkRunning] = useState(false);
  const [bulkDone,    setBulkDone]    = useState(0);
  const [bulkTotal,   setBulkTotal]   = useState(0);
  const [bulkCurrent, setBulkCurrent] = useState('');
  const [bulkAI,      setBulkAI]      = useState(false);
  const [bulkWaiting, setBulkWaiting] = useState(0); // seconds waiting for quota
  const [bulkErrors,  setBulkErrors]  = useState<string[]>([]);
  const stopRef = useRef(false);

  const runBulkSend = useCallback(async()=>{
    const c=cfgRef.current;
    if(!c.geminiKey||!c.ejsPublicKey||!c.ejsServiceId||!c.ejsTemplateId){
      flash('Fill in Gemini API key + all 3 EmailJS fields in Settings','err');
      setTab('settings');return;
    }
    const targets=leadsRef.current.filter(l=>l.contact_email&&l.status==='new');
    if(!targets.length){flash('No new leads with emails to send to','warn');return;}

    stopRef.current=false;
    setBulkRunning(true);setBulkDone(0);setBulkTotal(targets.length);
    setBulkCurrent('');setBulkAI(false);setBulkErrors([]);
    let done=0;const errs:string[]=[];

    for(const lead of targets){
      if(stopRef.current) break;
      setBulkCurrent(lead.business_name);setBulkAI(true);

      let body='',subj='';
      try{
        const gen = await aiGenerate(lead,c);
        body = gen.body; subj = gen.subject;
      } catch(e:any){
        errs.push(`${lead.business_name}: AI — ${e.message}`);
        setBulkAI(false);setBulkErrors([...errs]);continue;
      }
      setBulkAI(false);

      try{
        await sendEmail(lead,body,subj,c);
        done++;
        setLeads(leadsRef.current.map(l=>l.id===lead.id?{...l,status:'contacted',lastSentAt:new Date().toISOString()}:l));
        setBulkDone(done);
      } catch(e:any){
        errs.push(`${lead.business_name}: Send — ${e.message}`);
        setBulkErrors([...errs]);
      }
      await new Promise(r=>setTimeout(r,parseInt(c.sendDelay||'8')*1000));
    }

    setBulkRunning(false);setBulkAI(false);
    flash(`Done! ${done} sent${errs.length?` (${errs.length} failed)`:''}`,errs.length?'warn':'ok');
  },[flash]);

  // Single send modal
  const [previewLead, setPreviewLead] = useState<Lead|null>(null);
  const [previewBody, setPreviewBody] = useState('');
  const [previewSubj, setPreviewSubj] = useState('');
  const [previewGen,  setPreviewGen]  = useState(false);
  const [previewSend, setPreviewSend] = useState(false);

  const sendOne = useCallback(async(lead:Lead)=>{
    if(!cfgRef.current.geminiKey){flash('Add Gemini API key in Settings','warn');setTab('settings');return;}
    setPreviewLead(lead);setPreviewBody('');setPreviewSubj('');setPreviewGen(true);
    try{
      const gen = await aiGenerate(lead,cfgRef.current);
      setPreviewBody(gen.body);setPreviewSubj(gen.subject);
    } catch(e:any){flash('AI failed: '+e.message,'err');setPreviewLead(null);}
    setPreviewGen(false);
  },[flash]);

  const confirmSend=useCallback(async()=>{
    if(!previewLead||!previewBody)return;
    setPreviewSend(true);
    try{
      await sendEmail(previewLead,previewBody,previewSubj,cfgRef.current);
      setLeads(leadsRef.current.map(l=>l.id===previewLead.id?{...l,status:'contacted',lastSentAt:new Date().toISOString()}:l));
      flash(`Sent to ${previewLead.contact_email} ✓`);
      setPreviewLead(null);setPreviewBody('');setPreviewSubj('');
    } catch(e:any){flash('Send failed: '+e.message,'err');}
    setPreviewSend(false);
  },[previewLead,previewBody,previewSubj,flash]);

  const NAV=[
    {id:'dashboard',icon:'◈',label:'Dashboard'},
    {id:'leads',    icon:'◉',label:'Leads'},
    {id:'compose',  icon:'✦',label:'Compose'},
    {id:'replies',  icon:'💬',label:'Replies'},
    {id:'settings', icon:'◌',label:'Settings'},
  ];

  return <>
    <Script src="https://cdn.jsdelivr.net/npm/@emailjs/browser@4/dist/email.min.js" strategy="afterInteractive"/>
    <Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive"/>
    <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>

    <div style={{display:'flex',height:'100vh',background:C.bg,color:C.text,overflow:'hidden'}}>

      {toast&&<Toast key={toastKey} msg={toast.msg} type={toast.type} onDone={()=>setToast(null)}/>}

      {/* Generating overlay */}
      {previewGen&&(
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.9)',
          display:'flex',alignItems:'center',justifyContent:'center',zIndex:700,backdropFilter:'blur(10px)'}}>
          <div className="card" style={{padding:'32px 40px',textAlign:'center'}}>
            <div style={{fontSize:40,marginBottom:16}}>✨</div>
            <div style={{fontWeight:800,fontSize:16,marginBottom:8}}>Gemini is writing your email</div>
            <div style={{color:C.muted,fontSize:13,marginBottom:16}}>For {previewLead?.business_name}…</div>
            <div className="ai-dots" style={{display:'flex',justifyContent:'center'}}><span/><span/><span/></div>
          </div>
        </div>
      )}

      {/* Preview modal */}
      {previewLead&&previewBody&&!previewGen&&(
        <OverlayModal onClose={()=>{setPreviewLead(null);setPreviewBody('');}} width={620}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:18}}>
            <span style={{fontWeight:800,fontSize:16}}>📧 Preview & Send</span>
            <button onClick={()=>{setPreviewLead(null);setPreviewBody('');}}
              style={{background:'none',border:'none',color:C.muted,fontSize:22,cursor:'pointer'}}>×</button>
          </div>
          <div style={{background:C.card,borderRadius:8,padding:14,marginBottom:14,border:`1px solid ${C.b1}`,display:'flex',flexDirection:'column',gap:7}}>
            {[['To',previewLead.contact_email],['Subject',previewSubj],['From',`Robel Gudissa <${SENDER}>`]].map(([k,v])=>(
              <div key={k} style={{fontSize:12,display:'flex',gap:8}}>
                <span style={{color:C.muted,fontWeight:700,minWidth:60}}>{k}:</span>
                <span style={{color:k==='To'?C.blue:C.text,fontFamily:k==='To'?"'IBM Plex Mono',monospace":'inherit'}}>{v}</span>
              </div>
            ))}
          </div>
          <div style={{background:'#fff',borderRadius:8,padding:'22px 26px',color:'#1a1a1a',
            fontSize:13,lineHeight:1.9,fontFamily:'Georgia,serif',
            border:`1px solid ${C.b1}`,maxHeight:320,overflowY:'auto',whiteSpace:'pre-wrap'}}>
            {previewBody}
          </div>
          <div style={{display:'flex',gap:10,marginTop:16,justifyContent:'flex-end'}}>
            <button onClick={()=>{setPreviewLead(null);setPreviewBody('');}} className="btn btn-ghost">Close</button>
            <button onClick={confirmSend} disabled={previewSend} className="btn btn-primary" style={{minWidth:130}}>
              {previewSend?<><Spin size={12} color="#000"/> Sending…</>:'✉️ Send Now'}
            </button>
          </div>
        </OverlayModal>
      )}

      {/* Bulk progress */}
      {(bulkRunning||(bulkTotal>0&&!bulkRunning))&&(
        <div style={{position:'fixed',bottom:24,left:'50%',transform:'translateX(-50%)',
          background:C.surf,border:`1px solid ${C.green}44`,borderRadius:12,
          padding:'16px 22px',zIndex:500,minWidth:440,maxWidth:560,
          boxShadow:'0 20px 60px rgba(0,0,0,.8)',animation:'fadeUp .2s ease forwards'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:10}}>
            <div style={{display:'flex',alignItems:'center',gap:10}}>
              {bulkRunning?<Spin size={14}/>:<span style={{color:C.green,fontSize:16}}>✓</span>}
              <div>
                <div style={{fontWeight:700,fontSize:13}}>
                  {bulkRunning
                    ? bulkAI
                      ? `AI writing → ${bulkCurrent}`
                      : `Sending → ${bulkCurrent}`
                    : 'Campaign Complete'}
                </div>
                {bulkRunning&&bulkAI&&(
                  <div style={{fontSize:11,color:C.purple,display:'flex',alignItems:'center',gap:5,marginTop:2}}>
                    <span className="ai-dots"><span/><span/><span/></span> Gemini generating…
                  </div>
                )}
              </div>
            </div>
            <div style={{display:'flex',gap:8,alignItems:'center'}}>
              <span style={{fontFamily:"'IBM Plex Mono',monospace",fontSize:13,color:C.green,fontWeight:700}}>
                {bulkDone}/{bulkTotal}
              </span>
              {bulkRunning
                ?<button onClick={()=>{stopRef.current=true;flash('Stopping…','warn');}}
                    className="btn btn-danger btn-sm">⏹ Stop</button>
                :<button onClick={()=>{setBulkTotal(0);setBulkDone(0);}}
                    style={{background:'none',border:'none',color:C.muted,cursor:'pointer',fontSize:18}}>×</button>
              }
            </div>
          </div>
          <div className="progress-bar">
            <div className="progress-fill" style={{width:`${bulkTotal?Math.round(bulkDone/bulkTotal*100):0}%`}}/>
          </div>
          {bulkErrors.length>0&&(
            <div style={{marginTop:7,fontSize:11,color:C.red}}>
              ⚠️ {bulkErrors.length} failed: {bulkErrors.slice(0,2).join(', ')}{bulkErrors.length>2?` +${bulkErrors.length-2} more`:''}
            </div>
          )}
        </div>
      )}

      {/* SIDEBAR */}
      <aside style={{width:220,background:C.surf,borderRight:`1px solid ${C.b1}`,
        display:'flex',flexDirection:'column',flexShrink:0}}>
        <div style={{padding:'20px 18px 16px',borderBottom:`1px solid ${C.b1}`}}>
          <div style={{fontSize:17,fontWeight:900,letterSpacing:'-.03em',
            background:'linear-gradient(135deg,#00c882,#3b9eff)',
            WebkitBackgroundClip:'text',WebkitTextFillColor:'transparent',
            fontFamily:"'IBM Plex Mono',monospace"}}>⚡ OutreachOS</div>
          <div style={{fontSize:10,color:C.muted,marginTop:3,textTransform:'uppercase',letterSpacing:'.1em'}}>
            AI Outreach Platform
          </div>
        </div>
        <div style={{padding:'9px 18px',borderBottom:`1px solid ${C.b1}`,background:C.card,fontSize:11}}>
          <div style={{color:C.muted,fontSize:9,fontWeight:700,textTransform:'uppercase',letterSpacing:'.06em',marginBottom:2}}>
            Sending As
          </div>
          <div style={{color:C.green,fontFamily:"'IBM Plex Mono',monospace",fontSize:10,
            overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{SENDER}</div>
        </div>
        <nav style={{padding:'10px 8px',flex:1}}>
          {NAV.map(n=>(
            <div key={n.id} className={`nav-item${tab===n.id?' active':''}`}
              onClick={()=>setTab(n.id)}
              style={{color:tab===n.id?C.green:C.muted,fontWeight:tab===n.id?700:400}}>
              <span style={{fontSize:14,flexShrink:0}}>{n.icon}</span>
              <span style={{flex:1}}>{n.label}</span>
              {n.id==='leads'&&(
                <span style={{background:tab==='leads'?C.green:C.b2,color:tab==='leads'?'#000':C.muted,
                  borderRadius:10,padding:'1px 8px',fontSize:10,fontWeight:800,
                  fontFamily:"'IBM Plex Mono',monospace"}}>{leads.length}</span>
              )}
              {n.id==='replies'&&replies.length>0&&(
                <span style={{background:C.green,color:'#000',borderRadius:10,padding:'1px 8px',
                  fontSize:10,fontWeight:800,fontFamily:"'IBM Plex Mono',monospace"}}>{replies.length}</span>
              )}
            </div>
          ))}
        </nav>
        <div style={{padding:'10px 16px',borderTop:`1px solid ${C.b1}`}}>
          <div style={{display:'flex',alignItems:'center',gap:7,fontSize:11}}>
            <span className={`status-dot${gmailOk?' live':''}`}
              style={{background:gmailOk?C.green:C.dim}}/>
            <span style={{color:gmailOk?C.green:C.muted,fontWeight:600}}>
              {gmailOk?'Gmail Live':'Gmail Off'}
            </span>
          </div>
        </div>
        <div style={{padding:'14px 16px',borderTop:`1px solid ${C.b1}`}}>
          <div style={{display:'flex',alignItems:'center',gap:10}}>
            <div style={{width:34,height:34,borderRadius:'50%',
              background:'linear-gradient(135deg,#00c882,#3b9eff)',
              display:'flex',alignItems:'center',justifyContent:'center',
              fontSize:13,fontWeight:900,color:'#000',flexShrink:0,
              fontFamily:"'IBM Plex Mono',monospace"}}>RG</div>
            <div>
              <div style={{color:C.text,fontWeight:700,fontSize:12}}>{cfg.yourName||'Robel Gudissa'}</div>
              <div style={{color:C.muted,fontSize:10}}>{cfg.yourTitle||'Web Consultant'}</div>
            </div>
          </div>
        </div>
      </aside>

      {/* MAIN */}
      <main className="scroll-area" style={{flex:1,padding:'28px 32px'}}>
        {tab==='dashboard'&&<DashboardTab leads={leads} replies={replies} sentCount={sentCount}/>}
        {tab==='leads'&&(
          <LeadsTab leads={leads} replies={replies}
            onAdd={addLead} onEdit={editLead} onDelete={deleteLead}
            onSendOne={sendOne} bulkRunning={bulkRunning}
            bulkDone={bulkDone} bulkTotal={bulkTotal} onSendAll={runBulkSend}/>
        )}
        {tab==='compose'&&(
          <ComposeTab leads={leads} cfg={cfg} onSendAll={runBulkSend}
            bulkRunning={bulkRunning} bulkDone={bulkDone} bulkTotal={bulkTotal}
            bulkCurrent={bulkCurrent} bulkAI={bulkAI}/>
        )}
        {tab==='replies'&&(
          <RepliesTab replies={replies} gmailConnected={gmailOk}
            onRefresh={()=>checkReplies(true)} refreshing={refreshing}/>
        )}
        {tab==='settings'&&(
          <SettingsTab cfg={cfg} onSave={saveCfg}
            onGmailConnect={connectGmail} gmailConnected={gmailOk}
            onGoSend={()=>setTab('compose')}/>
        )}
      </main>
    </div>
  </>;
}
