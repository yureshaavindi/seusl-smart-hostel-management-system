import { formValues, validateLogin } from './authValidation.js';
import { serverFieldErrors } from './formErrors.js';
import { formErrorMessage } from './formErrors.js';
import ValidatedForm from './ValidatedForm.jsx';
import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, BedDouble, Building2, CheckCircle2, ChevronRight, Clock3, GraduationCap, Mail, MapPin, Phone, ShieldCheck, Users, Wrench, LifeBuoy, Globe2 } from 'lucide-react';
import { apiRequest } from './api/client.js';
import PublicRooms from './PublicRooms.jsx';
import UniversityContactCard from './UniversityContactCard.jsx';
import { AdminRecoveryPage, ForgotPasswordPage, ResetPasswordPage } from './PasswordRecovery.jsx';
import PasswordInput from './PasswordInput.jsx';
import HostelBrand from './HostelBrand.jsx';
import ThemeControl from './ThemeControl.jsx';
import SiteFooter from './SiteFooter.jsx';
import HostelAssistant from './HostelAssistant.jsx';

const nav = [['Home','/'],['About Us','/about'],['Available Rooms','/rooms'],['How to Use','/how-to-use'],['Contact Us','/contact'],['Emergency Help','/emergency']];
const villas = [
  {name:'Villa 1',description:'Four floors · 200 rooms · four beds per room',rooms:200,beds:800},
  {name:'Villa 2',description:'Four floors · 200 rooms · four beds per room',rooms:200,beds:800},
  {name:'Villa 3',description:'Four floors · 200 rooms · four beds per room',rooms:200,beds:800},
  {name:'Villa 4',description:'Four floors · 200 rooms · four beds per room',rooms:200,beds:800},
  {name:'Villa 5',description:'H1, H2 and H3 · demo assumes 50 rooms per building',rooms:150,beds:225}
];
const defaultPublicFees = [['Villa 1–4','Four-person room',2000,4],['Villa 5','Double room',1000,2],['Villa 5','Single room',500,1]];

function Header(){return <header className="public-header"><a className="public-brand" href="/"><HostelBrand/></a><nav aria-label="Public navigation">{nav.map(([label,path])=><a key={path} href={path}>{label}</a>)}</nav><ThemeControl/><div className="public-actions"><a className="public-login" href="/login">Login</a><a className="btn" href="/register">Register <ArrowRight size={15}/></a></div></header>}
function EmergencyCard({contact}){return <section className="emergency-card"><div className="emergency-symbol"><LifeBuoy size={27}/></div><div><span className="public-eyebrow">EMERGENCY ASSISTANCE</span><h2>Medical Emergency — Call 1990</h2><p>For urgent medical help, call Suwa Seriya directly. This website does not dispatch an ambulance or share your location. <a href="https://www.1990.lk/faquestions/how-can-i-request-for-an-ambulance/" target="_blank" rel="noreferrer">Suwa Seriya information</a></p>{contact?.emergencyContactsVerified&&<div className="verified-emergency-links">{contact.securityPhone&&<a href={`tel:${contact.securityPhone}`}>University security · {contact.securityPhone}</a>}{contact.hostelEmergencyPhone&&<a href={`tel:${contact.hostelEmergencyPhone}`}>Hostel office · {contact.hostelEmergencyPhone}</a>}</div>}</div><a className="emergency-call" href="tel:1990"><Phone size={18}/> Call 1990</a></section>}
const heroImages = ['/images/hostel-1.png', '/images/hostel-2.png', '/images/hostel-3.png'];

function HomeHero() {
  const [activeSlide, setActiveSlide] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false
  );

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updatePreference = () => setReducedMotion(preference.matches);
    updatePreference();
    if (typeof preference.addEventListener === 'function') {
      preference.addEventListener('change', updatePreference);
      return () => preference.removeEventListener('change', updatePreference);
    }
    // Support older browsers without MediaQueryList.addEventListener.
    if (typeof preference.addListener === 'function') {
      preference.addListener(updatePreference);
      return () => preference.removeListener(updatePreference);
    }
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    const timer = window.setInterval(() => {
      setActiveSlide(current => (current + 1) % heroImages.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [activeSlide, reducedMotion]);

  return <section className="public-hero public-hero-slideshow">
    <div className="hero-backgrounds" aria-hidden="true">
      {heroImages.map((src, index) => <img
        key={src}
        src={src}
        alt=""
        className={`hero-background${index === activeSlide ? ' is-active' : ''}`}
        loading="eager"
        decoding="async"
      />)}
    </div>
    <div className="public-hero-copy"><span className="public-eyebrow">SOUTH EASTERN UNIVERSITY OF SRI LANKA</span><h1>Welcome to SEUSL Smart University Hostel Management System</h1><p>Explore hostel accommodation, check room availability, and follow your application through the approval process.</p><div className="public-hero-actions"><a className="btn" href="/register/student">Register as Student <ArrowRight size={16}/></a><a className="btn light" href="/register/warden">Register as Sub-Warden</a><a className="text-link light-link" href="/rooms">View available rooms <ChevronRight size={15}/></a></div></div><div className="public-illustration" aria-hidden="true"><Building2 size={125} strokeWidth={1}/><div><BedDouble/><span>Campus living</span></div><i/><i/><i/></div>
    <div className="hero-slide-dots" role="group" aria-label="Hostel photographs">
      {heroImages.map((src, index) => <button
        key={src}
        type="button"
        className={`hero-slide-dot${index === activeSlide ? ' is-active' : ''}`}
        aria-label={`Show hostel photograph ${index + 1} of ${heroImages.length}`}
        aria-current={index === activeSlide ? 'true' : undefined}
        onClick={() => setActiveSlide(index)}
      ><span aria-hidden="true"/></button>)}
    </div>
  </section>;
}

function HomePage({contact}){const [paymentSettings,setPaymentSettings]=useState(null);const [feeError,setFeeError]=useState('');useEffect(()=>{let active=true,sequence=0;const load=async()=>{const request=++sequence;try{const result=await apiRequest('/public/payment-settings');if(active&&request===sequence){setPaymentSettings(Array.isArray(result.settings)?result.settings:[]);setFeeError('')}}catch(error){if(active&&request===sequence)setFeeError(formErrorMessage(error))}};void load();const timer=window.setInterval(()=>void load(),15000);const refreshOnSettingsChange=()=>void load();window.addEventListener('portal-payment-settings-refresh',refreshOnSettingsChange);return()=>{active=false;window.clearInterval(timer);window.removeEventListener('portal-payment-settings-refresh',refreshOnSettingsChange)}},[]);const feeRows=paymentSettings?.map(setting=>[setting.hostelType==='male'?'Male Hostel':'Female Hostel',`${setting.villa} · ${setting.roomType}`,setting.annualRoomFee,setting.standardCapacity])||[];return <><HomeHero/><section className="public-section"><div className="section-title"><span className="public-eyebrow">ACCOMMODATION</span><h2>Five villas, one simple place to start</h2><p>Review room information and submit a preference. An administrator confirms any final allocation.</p></div><div className="public-villas">{villas.map(v=><article className="public-villa" key={v.name}><Building2/><h3>{v.name}</h3><p>{v.description}</p><a href="/rooms">Check availability <ArrowRight size={14}/></a></article>)}</div></section><section className="public-section facilities"><div className="section-title"><span className="public-eyebrow">HOSTEL FACILITIES</span><h2>Designed for student life</h2></div><div className="facility-grid">{[['Rooms & beds',BedDouble,'Room configurations vary by villa and room type.'],['Water & electricity',CheckCircle2,'Water and electricity are available.'],['Shared facilities',Users,'Common washrooms and toilets are provided.'],['Maintenance support',Wrench,'Submit and track maintenance complaints through the demo portal.'],['Hostel rules',ShieldCheck,'Cooking is prohibited in hostel rooms.']].map(([title,Icon,body])=><article key={title}><Icon/><b>{title}</b><p>{body}</p></article>)}</div></section><section className="public-section" id="hostel-fees"><div className="section-title"><span className="public-eyebrow">ANNUAL ACCOMMODATION FEES</span><h2>Equal sharing by standard room capacity</h2><p>Each student’s annual contribution is calculated from the room fee and standard capacity. Vacant beds do not increase a student’s contribution.</p></div>{feeError&&<p className="api-message error" role="alert">{paymentSettings===null ? 'Current fee settings could not be loaded.' : 'Current fee settings could not be refreshed. Previously loaded values are still shown.'} {feeError}</p>}<div className="public-table-scroll"><table><thead><tr><th>Hostel</th><th>Room type</th><th>Annual room fee</th><th>Annual fee per student</th></tr></thead><tbody>{paymentSettings===null?<tr><td colSpan="4">{feeError ? 'Current fees unavailable' : 'Loading current fee settings…'}</td></tr>:feeRows.length?feeRows.map(([hostel,room,fee,capacity])=><tr key={`${hostel}-${room}`}><td>{hostel}</td><td>{room}</td><td>LKR {Number(fee).toLocaleString()} / room / year</td><td>LKR {(Number(fee)/Number(capacity)).toLocaleString()} / student / year</td></tr>):<tr><td colSpan="4">No current fee settings are available.</td></tr>}</tbody></table></div></section><section className="public-section how-preview"><div><span className="public-eyebrow">HOW IT WORKS</span><h2>Register, wait for review, then sign in</h2><p>Registration records are pending until an administrator reviews them. A preferred room is not a confirmed allocation.</p><a className="btn" href="/how-to-use">See the step-by-step guide <ArrowRight size={16}/></a></div><div className="step-list"><p><span>01</span> Choose Student or Sub-Warden registration</p><p><span>02</span> Submit your details and room preference</p><p><span>03</span> Wait for administrator approval</p><p><span>04</span> Use the matching role portal</p></div></section><div className="public-section"><EmergencyCard contact={contact}/></div><section className="public-contact-strip"><MapPin/><div><b>University contact information</b><p>General university and administration contacts are listed on the Contact Us page. No hostel-specific office numbers are listed.</p></div><a href="/contact">Contact page <ArrowRight size={15}/></a></section></>}

function RoomsPage({roomRows,availableBeds,annualRoomFee,studentFee,genderForVilla}){const [villa,setVilla]=useState('All villas'),[building,setBuilding]=useState('All buildings'),[floor,setFloor]=useState('All floors'),[type,setType]=useState('All types'),[gender,setGender]=useState('All eligibility'),[availableOnly,setAvailableOnly]=useState(false);const buildings=useMemo(()=>[...new Set(roomRows.filter(r=>villa==='All villas'||r.villa===villa).map(r=>r.building))],[roomRows,villa]);const floors=useMemo(()=>[...new Set(roomRows.filter(r=>(villa==='All villas'||r.villa===villa)&&(building==='All buildings'||r.building===building)).map(r=>r.floor))],[roomRows,villa,building]);const rows=roomRows.filter(r=>(villa==='All villas'||r.villa===villa)&&(building==='All buildings'||r.building===building)&&(floor==='All floors'||String(r.floor)===floor)&&(type==='All types'||r.type===type)&&(gender==='All eligibility'||genderForVilla(r.villa)===gender)&&(!availableOnly||availableBeds(r.id)>0));return <main className="public-page"><div className="page-heading"><span className="public-eyebrow">PUBLIC ROOM DIRECTORY</span><h1>Available Rooms</h1><p>Availability is calculated from demo allocations and pending room preferences. No resident names or private records are displayed.</p></div><div className="room-filters"><label>Villa<select value={villa} onChange={e=>{setVilla(e.target.value);setBuilding('All buildings');setFloor('All floors')}}><option>All villas</option>{villas.map(v=><option key={v.name}>{v.name}</option>)}</select></label><label>Building<select value={building} onChange={e=>setBuilding(e.target.value)}><option>All buildings</option>{buildings.map(b=><option key={b}>{b}</option>)}</select></label><label>Floor<select value={floor} onChange={e=>setFloor(e.target.value)}><option>All floors</option>{floors.map(f=><option key={f} value={String(f)}>{f===0?'Ground floor':`Floor ${f}`}</option>)}</select></label><label>Room type<select value={type} onChange={e=>setType(e.target.value)}><option>All types</option>{[...new Set(roomRows.map(r=>r.type))].map(t=><option key={t}>{t}</option>)}</select></label><label>Gender eligibility<select value={gender} onChange={e=>setGender(e.target.value)}><option>All eligibility</option><option>Female</option><option>Male</option><option>Not configured</option></select></label><label className="availability-check"><input type="checkbox" checked={availableOnly} onChange={e=>setAvailableOnly(e.target.checked)}/> Available only</label></div><p className="muted">{rows.length.toLocaleString()} rooms · public aggregate view</p><div className="room-cards">{rows.slice(0,120).map(r=>{const free=availableBeds(r.id);return <article className="room-card" key={r.id}><div className="room-card-head"><BedDouble/><span className={`room-status ${free?'open':'full'}`}>{free?'Available':'Full'}</span></div><h3>{r.id}</h3><p>{r.villa}{r.villa==='Villa 5'?` · ${r.building}`:''} · {r.floor===0?'Ground floor':`Floor ${r.floor}`}</p><dl><div><dt>Room type</dt><dd>{r.type}</dd></div><div><dt>Total beds</dt><dd>{r.capacity}</dd></div><div><dt>Available beds</dt><dd>{free}</dd></div><div><dt>Gender eligibility</dt><dd>{genderForVilla(r.villa)}</dd></div><div><dt>Annual room fee</dt><dd>LKR {annualRoomFee(r).toLocaleString()}</dd></div><div><dt>Annual fee per student</dt><dd>LKR {studentFee(r).toLocaleString()}</dd></div></dl><a href="/register">Choose as preference <ArrowRight size={14}/></a></article>})}</div>{rows.length>120&&<p className="demo-callout">Showing the first 120 matches. Filter by villa, building, floor, or room type to narrow the directory.</p>}<p className="demo-callout">Room preferences are not confirmed allocations. Villa 5’s displayed count follows this prototype’s assumption of 50 rooms in each H1, H2, and H3 building; confirm the official count before deployment.</p></main>}

function RoleSelection(){return <main className="public-page narrow-page"><div className="page-heading center"><span className="public-eyebrow">CREATE A REQUEST</span><h1>Who are you registering as?</h1><p>Choose one registration path. Student and sub-warden forms are separate.</p></div><div className="role-cards"><a href="/register/student"><GraduationCap/><h2>Student Registration</h2><p>Submit your student details and accommodation preference for administrator review.</p><span>Continue as Student <ArrowRight size={16}/></span></a><a href="/register/warden"><ShieldCheck/><h2>Sub-Warden Registration</h2><p>Request a sub-warden account for one configured villa. Approval is required.</p><span>Continue as Sub-Warden <ArrowRight size={16}/></span></a></div><p className="demo-callout">Administrator accounts are provisioned. Public administrator registration is not available.</p></main>}
function LoginPage(){
  const [role,setRole]=useState('Student'),[registrationNumber,setRegistrationNumber]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(false),[retryByRole,setRetryByRole]=useState({}),[fieldErrors,setFieldErrors]=useState({});
  useEffect(()=>{const timer=window.setInterval(()=>setRetryByRole(current=>Object.fromEntries(Object.entries(current).map(([key,value])=>[key,Math.max(0,value-1)]))),1000);return()=>window.clearInterval(timer)},[]);
  const remaining=retryByRole[role]||0;
  const retryLabel=`${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,'0')}`;
  const submit=async e=>{e.preventDefault();if(loading||remaining>0)return;setLoading(true);setError('');setFieldErrors({});try{const result=await apiRequest('/auth/login',{method:'POST',body:{role:role.toLowerCase(),registrationNumber,password}});window.location.assign(result.redirectTo)}catch(e){const fields=serverFieldErrors(e,{},['registrationNumber','password']);setFieldErrors(fields);setError(Object.keys(fields).length?'':formErrorMessage(e));if(e.status===429&&e.retryAfterSeconds)setRetryByRole(current=>({...current,[role]:e.retryAfterSeconds}))}finally{setLoading(false)}};
  return <main className="public-page narrow-page"><div className="page-heading center"><span className="public-eyebrow">SECURE PORTAL</span><h1>Login</h1><p>Use your registered identifier and password. Pending accounts must wait for administrator review.</p></div><div className="login-tabs">{['Student','Warden','Admin'].map(r=><button type="button" key={r} className={role===r?'selected':''} onClick={()=>{setRole(r);setError('');setFieldErrors({})}}>{r==='Warden'?'Sub-Warden':r}</button>)}</div><ValidatedForm className="public-form" onSubmit={submit} validate={element=>validateLogin(formValues(element))} serverErrors={fieldErrors}><label>{role==='Admin'?'Provisioned administrator ID':'Registration number'}<input name="registrationNumber" autoComplete="username" value={registrationNumber} onChange={e=>setRegistrationNumber(e.target.value)} placeholder={role==='Admin'?'Administrator identifier':role==='Warden'?'SW/[approved code]/V1/01':'SEU/IS/21/ICT/001'} required/></label><label>Password<PasswordInput name="password" aria-label="Password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)} required/></label><div className="forgot-password-link"><a href="/forgot-password">Forgot Password?</a></div>{error&&<p role="alert" className="api-message error">{error}</p>}{remaining>0&&<p role="status" className="api-message">Please wait {retryLabel} before trying to sign in as {role==='Warden'?'Sub-Warden':role}.</p>}<button className="btn" type="submit" disabled={loading||remaining>0}>{loading?'Signing in…':remaining>0?`Try again in ${retryLabel}`:'Login'}</button></ValidatedForm><div className="demo-preview-links"><b>Need an account?</b><a href="/register">Registration requires administrator approval <ArrowRight size={14}/></a></div></main>
}

function RegistrationPreferencePage(){
  const [registrationNumber,setRegistrationNumber]=useState(''),[password,setPassword]=useState(''),[hostelType,setHostelType]=useState(''),[villa,setVilla]=useState(''),[roomId,setRoomId]=useState(''),[rooms,setRooms]=useState([]),[loadingRooms,setLoadingRooms]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
  useEffect(()=>{let active=true;if(!hostelType){setRooms([]);return()=>{active=false}}setLoadingRooms(true);apiRequest(`/public/rooms?hostelType=${hostelType}`).then(data=>{if(active){setRooms(data.rooms||[]);setRoomId('')}}).catch(e=>{if(active)setError(formErrorMessage(e))}).finally(()=>{if(active)setLoadingRooms(false)});return()=>{active=false}},[hostelType]);
  const villas=[...new Set(rooms.map(room=>room.villa))],availableRooms=rooms.filter(room=>room.villa===villa&&room.availableBeds>0);
  const submit=async event=>{event.preventDefault();setSaving(true);setError('');setNotice('');try{const result=await apiRequest('/auth/registration/preference',{method:'POST',body:{registrationNumber,password,hostelType,preferredVilla:villa,preferredRoom:roomId}});setNotice(result.message);setPassword('')}catch(e){setError(formErrorMessage(e))}finally{setSaving(false)}};
  return <main className="public-page narrow-page"><div className="page-heading"><span className="public-eyebrow">PENDING APPLICATION</span><h1>Update room preference</h1><p>Verify with your registration number and password. Only your own pending application can be changed; this will not reserve a bed or approve the registration.</p></div><ValidatedForm className="public-form" onSubmit={submit}><label>University registration number<input name="registrationNumber" autoComplete="username" required value={registrationNumber} onChange={e=>setRegistrationNumber(e.target.value)}/></label><label>Password<PasswordInput name="password" aria-label="Password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)}/></label><label>Registered hostel section<select name="hostelType" required value={hostelType} onChange={e=>{setHostelType(e.target.value);setVilla('');setRoomId('')}}><option value="">Select section</option><option value="male">Male Hostel</option><option value="female">Female Hostel</option></select></label><label>Preferred villa<select name="preferredVilla" required disabled={!hostelType||loadingRooms} value={villa} onChange={e=>{setVilla(e.target.value);setRoomId('')}}><option value="">{loadingRooms?'Loading villas…':'Select villa'}</option>{villas.map(name=><option key={name}>{name}</option>)}</select></label><label>Available room<select name="preferredRoom" required disabled={!villa||loadingRooms||availableRooms.length===0} value={roomId} onChange={e=>setRoomId(e.target.value)}><option value="">{availableRooms.length?'Select room':'No available rooms in this villa'}</option>{availableRooms.map(room=><option key={room.roomId} value={room.roomId}>{room.roomId} · {room.availableBeds} vacant {room.availableBeds===1?'bed':'beds'}</option>)}</select></label>{error&&<p role="alert" className="api-message error">{error}</p>}{notice&&<p role="status" className="api-message success">{notice}</p>}<button className="btn" type="submit" disabled={saving||!roomId}>{saving?'Saving…':'Save room preference'}</button></ValidatedForm><div className="demo-preview-links"><a href="/login">Go to Login <ArrowRight size={14}/></a></div></main>;
}
function AboutPage(){return <main className="public-page"><div className="page-heading"><span className="public-eyebrow">ABOUT THE SYSTEM</span><h1>Hostel information in one place</h1><p>The SEUSL Smart University Hostel Management System is a frontend demonstration for exploring accommodation workflows.</p></div><div className="public-content-grid"><article><h2>Purpose</h2><p>Provide a clear starting point for room information, registration requests, accommodation administration, maintenance reporting, and annual payment tracking.</p></article><article><h2>Accommodation services</h2><p>The prototype models five villas, room preferences, approval steps, allocations, complaints, announcements, and equal annual fee sharing.</p></article><article><h2>Privacy and security</h2><p>Public room availability shows room-level capacity only. This demo has no server authentication or backend authorization and must not contain real student data.</p></article></div><h2 className="subheading">Five villas</h2><div className="public-villas">{villas.map(v=><article className="public-villa" key={v.name}><Building2/><h3>{v.name}</h3><p>{v.description}</p></article>)}</div></main>}
function GuidePage(){return <main className="public-page"><div className="page-heading"><span className="public-eyebrow">HELP & GUIDANCE</span><h1>How to Use</h1><p>Registration and portal steps in the current demonstration.</p></div><div className="guide-columns"><article><h2><GraduationCap/> Student guide</h2><ol>{['Open Home and choose Register.','Select Student Registration.','Complete personal details and review available rooms.','Submit your preferred room and wait for Admin approval.','After approval, sign in with your registration number and password.','Use the Student Dashboard to review allocation, annual payment, announcements, and complaints.','Submit a maintenance complaint and track its status.','Use Emergency Help or the Contact page when needed.'].map(x=><li key={x}>{x}</li>)}</ol></article><article><h2><ShieldCheck/> Sub-Warden guide</h2><ol>{['Choose Sub-Warden Registration.','Complete the sub-warden form for the intended villa.','Wait for Admin approval.','Sign in with the sub-warden registration number and password.','Review only your assigned villa’s students, complaints, and payment status.','Update complaint progress where permitted.','Use Emergency Help when necessary.'].map(x=><li key={x}>{x}</li>)}</ol></article><article><h2><Wrench/> How to Submit a Complaint</h2><ol>{['Open Student Dashboard and choose Complaints.','Click New Complaint.','Select a category and describe the issue.','Submit and track the complaint status.'].map(x=><li key={x}>{x}</li>)}</ol><p>You can attach one damage photo and optionally request AI analysis for staff review.</p></article><article><h2><Phone/> University contacts</h2><p>The Contact Us page lists university-wide contact information. Hostel-specific telephone numbers, email addresses, office hours, and contact persons are not published.</p><a href="/contact">Go to Contact Us <ArrowRight size={14}/></a></article></div></main>}
function ContactPage(){
  const [options,setOptions]=useState([]);
  const [optionsError,setOptionsError]=useState('');
  const [hostelType,setHostelType]=useState('');
  const [villa,setVilla]=useState('');
  const [warden,setWarden]=useState(null);
  const [wardenMessage,setWardenMessage]=useState('');
  const [wardenLoading,setWardenLoading]=useState(false);
  const [wardenError,setWardenError]=useState('');
  const [isStudent,setIsStudent]=useState(false);
  const [sessionError,setSessionError]=useState('');

  useEffect(()=>{
    let active=true;
    apiRequest('/public/wardens/contact-options').then(result=>{
      if(active)setOptions(result.options);
    }).catch(requestError=>{
      if(active)setOptionsError(formErrorMessage(requestError));
    });
    apiRequest('/auth/me').then(async ({user})=>{
      if(user.role!=='student')return;
      setIsStudent(true);
      const allocationResult=await apiRequest('/student/allocation');
      if(!active)return;
      if(allocationResult.allocation){
        setHostelType(allocationResult.allocation.hostelType);
        setVilla(allocationResult.allocation.villa);
      }
    }).catch(requestError=>{
      if(active&&requestError.status!==401)setSessionError(formErrorMessage(requestError));
    });
    return()=>{active=false};
  },[]);

  useEffect(()=>{
    if(!hostelType||!villa||!options.some(option=>option.hostelType===hostelType&&option.villa===villa)){
      setWarden(null);setWardenMessage('');setWardenError('');
      return;
    }
    let active=true;
    const villaNumber=villa.replace('Villa ','');
    const refresh=async()=>{
      setWardenLoading(true);setWardenError('');
      try{
        const result=await apiRequest(`/public/wardens/contact?${new URLSearchParams({hostelType,villa:villaNumber})}`);
        if(active){setWarden(result.warden);setWardenMessage(result.message||'')}
      }catch(requestError){
        if(active)setWardenError(formErrorMessage(requestError));
      }finally{
        if(active)setWardenLoading(false);
      }
    };
    void refresh();
    const timer=setInterval(()=>void refresh(),30000);
    return()=>{active=false;clearInterval(timer)};
  },[hostelType,villa,options]);

  const hostels=[...new Set(options.map(option=>option.hostelType))];
  const villasForHostel=options.filter(option=>option.hostelType===hostelType).map(option=>option.villa);

  return <main className="public-page">
    <div className="page-heading"><span className="public-eyebrow">SOUTH EASTERN UNIVERSITY OF SRI LANKA</span><h1>Contact Us</h1><p>University-wide contact information is provided below. Warden phone numbers are shown only with administrator approval.</p></div>
    <div className="contact-layout">
      <div className="contact-info-stack">
        <UniversityContactCard/>
        <section className="warden-contact-card">
          <div className="warden-contact-title"><span className="contact-icon"><ShieldCheck size={21}/></span><div><span className="public-eyebrow">HOSTEL STAFF</span><h2>Contact Your Warden</h2></div></div>
          <p className="warden-contact-intro">Select your hostel and villa to find the assigned warden. Public contact details require administrator approval.</p>
          {optionsError&&<p className="api-message error" role="alert">{optionsError}</p>}
          {sessionError&&<p className="api-message error" role="alert">{sessionError}</p>}
          <div className="warden-contact-selectors">
            <label>Hostel Type<select value={hostelType} onChange={event=>{setHostelType(event.target.value);setVilla('')}}><option value="">Select hostel type</option>{hostels.map(type=><option key={type} value={type}>{type==='male'?'Male Hostel':'Female Hostel'}</option>)}</select></label>
            <label>Villa<select value={villa} disabled={!hostelType||!villasForHostel.length} onChange={event=>setVilla(event.target.value)}><option value="">Select villa</option>{villasForHostel.map(name=><option key={name} value={name}>{name}</option>)}</select></label>
          </div>
          {wardenLoading&&<p className="warden-contact-state" role="status"><Clock3 size={16}/> Looking up assigned warden…</p>}
          {wardenError&&<p className="api-message error" role="alert">{wardenError}</p>}
          {wardenMessage&&<p className="warden-contact-state" role="status">{wardenMessage}</p>}
          {!optionsError&&!hostelType&&options.length===0&&<p className="warden-contact-state">Warden contact details are not available yet.</p>}
          {hostelType&&!villa&&<p className="warden-contact-state">Choose a villa configured for this hostel.</p>}
          {!wardenLoading&&hostelType&&villa&&!wardenError&&!warden&&!wardenMessage&&<p className="warden-contact-state" role="status">Warden contact details are not available yet or have not been approved for public display.</p>}
          {warden&&<div className="warden-contact-result"><h3>{warden.fullName}</h3><p>{warden.hostelType==='male'?'Male Hostel':'Female Hostel'} · {warden.villa}</p><p>Warden room: {warden.roomNumber}</p><a className="warden-phone-link" href={`tel:${warden.phone}`}><Phone size={17}/>{warden.phone}</a><div className="warden-contact-actions"><a className="btn" href={`tel:${warden.phone}`}><Phone size={15}/>Call Warden</a>{isStudent&&<a className="btn light" href="/student/messages">Contact My Warden</a>}</div></div>}
          {isStudent&&!warden&&<a className="warden-message-link" href="/student/messages">Open Contact My Warden</a>}
        </section>
      </div>
    </div>
  </main>;
}
function EmergencyPage({contact}){return <main className="public-page narrow-page"><div className="page-heading center"><span className="public-eyebrow">AVAILABLE WITHOUT LOGIN</span><h1>Emergency Help</h1><p>For urgent medical assistance, call emergency services directly. The application does not dispatch an ambulance, contact anyone, or share your location.</p></div><EmergencyCard contact={contact}/><div className="emergency-instructions"><h2>Medical Emergency — Call 1990</h2><p>Tap the call button on a supported phone to open its dialer. Tell the operator your location and the help needed.</p><p>No hostel-specific emergency contact has been published. University-wide telephone and administration contacts are listed on the <a href="/contact">Contact Us page</a>.</p></div></main>}
function PublicSite({path,children,contact,registrationTitle,...roomProps}){let content;switch(path){case '/about':content=<AboutPage/>;break;case '/rooms':content=<PublicRooms/>;break;case '/how-to-use':content=<GuidePage/>;break;case '/contact':content=<ContactPage contact={contact}/>;break;case '/emergency':content=<EmergencyPage contact={contact}/>;break;case '/register':content=<RoleSelection/>;break;case '/register/student':case '/register/warden':content=<main className="public-page narrow-page"><div className="page-heading"><span className="public-eyebrow">REGISTRATION REQUEST</span><h1>{registrationTitle || (path.endsWith('/student')?'Student Registration':'Sub-Warden Registration')}</h1><p>Complete this separate registration form and wait for administrator approval.</p></div>{children}</main>;break;case '/login':content=<LoginPage/>;break;case '/forgot-password':content=<ForgotPasswordPage/>;break;case '/admin-recovery':content=<AdminRecoveryPage/>;break;case '/reset-password':content=<ResetPasswordPage/>;break;case '/registration-preference':content=<RegistrationPreferencePage/>;break;case '/register/submitted':content=<main className="public-page narrow-page"><div className="page-heading center"><CheckCircle2 size={42}/><h1>Registration submitted</h1><p>Your registration was saved and is awaiting administrator approval. Login becomes available after an administrator approves your account. If your preferred room becomes unavailable, you can update your preference before approval.</p><div className="public-hero-actions"><a className="btn" href="/login">Go to Login <ArrowRight size={15}/></a><a className="btn light" href="/registration-preference">Update room preference</a><a className="text-link" href="/">Return Home</a></div></div></main>;break;default:content=<HomePage contact={contact}/>}return <div className="public-shell"><Header/>{content}<SiteFooter/><HostelAssistant/></div>}

export default PublicSite;
