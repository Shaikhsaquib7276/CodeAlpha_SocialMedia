import {Check,Palette} from "lucide-react";
export const themes=[
 {id:"light",label:"Classic",description:"Clean emerald and white",bg:"#f5f6f8",surface:"#ffffff",accent:"#176b51"},
 {id:"dark",label:"Midnight",description:"Deep green charcoal",bg:"#111a17",surface:"#1a2621",accent:"#79d8b1"},
 {id:"ocean",label:"Ocean",description:"Cool blue and slate",bg:"#eaf3fa",surface:"#ffffff",accent:"#1766a0"},
 {id:"violet",label:"Lavender",description:"Soft violet and pearl",bg:"#f4effb",surface:"#ffffff",accent:"#7342a8"},
 {id:"sunset",label:"Terracotta",description:"Warm coral and cream",bg:"#f9f1e9",surface:"#fffaf5",accent:"#a64932"},
 {id:"system",label:"System",description:"Follow your device",bg:"#dce2e8",surface:"#ffffff",accent:"#516273"}
] as const;
export type Theme=typeof themes[number]["id"];
export function readTheme(userId:string):Theme{
 try{const v=localStorage.getItem("cl-theme:"+userId)??localStorage.getItem("cl-theme");return themes.some(t=>t.id===v)?v as Theme:"system";}catch{return "system";}
}
export function ThemePicker({theme,onChange}:{theme:Theme;onChange:(t:Theme)=>void}){
 return <section className="card contentcard cl-theme-card"><div className="sectionhead"><h2><Palette size={22}/> Appearance</h2><span className="small">Entire website</span></div><p className="small">Choose your personal color theme. Your choice is saved on this device.</p><div className="cl-theme-options">{themes.map(t=><button key={t.id} className={"cl-theme-option "+(theme===t.id?"selected":"")} aria-pressed={theme===t.id} onClick={()=>onChange(t.id)}><span className="cl-theme-swatch" style={{background:t.bg}}><span style={{background:t.surface}}><i style={{background:t.accent}}/><i style={{background:t.accent,opacity:.35}}/><i style={{background:t.accent,opacity:.15}}/></span><b style={{background:t.accent}}>{theme===t.id?<Check size={16}/>:null}</b></span><strong>{t.label}</strong><small>{t.description}</small></button>)}</div></section>;
}
