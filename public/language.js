(() => {
  const languages = {
    en: {name:"English", map:{}},
    xh: {name:"isiXhosa", map:{
      "Home":"Ekhaya","Find a place":"Fumana indawo","Holiday stays":"Iindawo zeeholide","My messages":"Imiyalezo yam","How it works":"Isebenza njani","Property Partner Login":"Ngena njengeQabane lePropati","Find your next place":"Fumana indawo yakho elandelayo","Where are you going?":"Uya phi?","Property type":"Uhlobo lwepropati","Stay length":"Ixesha lokuhlala","Maximum price (ZAR)":"Elona xabiso liphezulu (ZAR)","Guests (minimum)":"Iindwendwe (ubuncinane)","Wi-Fi available":"I-Wi-Fi iyafumaneka","Search places":"Khangela iindawo","Clear filters":"Cima izihluzi","Places worth discovering":"Iindawo ezifanele ukufunyanwa","Explore places":"Jonga iindawo","Find a long-term home":"Fumana indawo yokuhlala ixesha elide","Book a short stay":"Bhukisha indawo yokuhlala ixesha elifutshane","Your messages":"Imiyalezo yakho","Conversations":"Iincoko","Choose a conversation":"Khetha incoko","Write your message…":"Bhala umyalezo wakho…","Send":"Thumela","SEND":"THUMELA","Back to properties":"Buyela kwiipropati","Guest enquiry messages":"Imiyalezo yemibuzo yeendwendwe","Clear all enquiries":"Cima yonke imibuzo","Choose a guest enquiry":"Khetha umbuzo wendwendwe","Select a room to read and reply.":"Khetha igumbi ukuze ufunde uphendule.","Write a reply…":"Bhala impendulo…","App Developer:":"Umphuhlisi we-App:"}},
    zu: {name:"isiZulu", map:{
      "Home":"Ekhaya","Find a place":"Thola indawo","Holiday stays":"Izindawo zamaholide","My messages":"Imilayezo yami","How it works":"Kusebenza kanjani","Property Partner Login":"Ngena Njengozakwethu Wendawo","Find your next place":"Thola indawo yakho elandelayo","Where are you going?":"Uyaphi?","Property type":"Uhlobo lwendawo","Stay length":"Isikhathi sokuhlala","Maximum price (ZAR)":"Intengo ephezulu (ZAR)","Guests (minimum)":"Izivakashi (okungenani)","Wi-Fi available":"I-Wi-Fi iyatholakala","Search places":"Sesha izindawo","Clear filters":"Sula izihlungi","Places worth discovering":"Izindawo ezifanele ukuzithola","Explore places":"Hlola izindawo","Find a long-term home":"Thola ikhaya lesikhathi eside","Book a short stay":"Bhukha indawo yokuhlala isikhashana","Your messages":"Imilayezo yakho","Conversations":"Izingxoxo","Choose a conversation":"Khetha ingxoxo","Write your message…":"Bhala umlayezo wakho…","Send":"Thumela","SEND":"THUMELA","Back to properties":"Buyela ezindaweni","Guest enquiry messages":"Imilayezo yemibuzo yezivakashi","Clear all enquiries":"Sula yonke imibuzo","Choose a guest enquiry":"Khetha umbuzo wesivakashi","Select a room to read and reply.":"Khetha igumbi ukuze ufunde uphendule.","Write a reply…":"Bhala impendulo…","App Developer:":"Umthuthukisi wohlelo lokusebenza:"}},
    af: {name:"Afrikaans", map:{
      "Home":"Tuis","Find a place":"Vind 'n plek","Holiday stays":"Vakansieverblyf","My messages":"My boodskappe","How it works":"Hoe dit werk","Property Partner Login":"Eiendomsvennoot-aanmelding","Find your next place":"Vind jou volgende plek","Where are you going?":"Waarheen gaan jy?","Property type":"Eiendomstipe","Stay length":"Verblyftydperk","Maximum price (ZAR)":"Maksimum prys (ZAR)","Guests (minimum)":"Gaste (minimum)","Wi-Fi available":"Wi-Fi beskikbaar","Search places":"Soek plekke","Clear filters":"Vee filters uit","Places worth discovering":"Plekke om te ontdek","Explore places":"Verken plekke","Find a long-term home":"Vind 'n langtermynhuis","Book a short stay":"Bespreek 'n kort verblyf","Your messages":"Jou boodskappe","Conversations":"Gesprekke","Choose a conversation":"Kies 'n gesprek","Write your message…":"Skryf jou boodskap…","Send":"Stuur","SEND":"STUUR","Back to properties":"Terug na eiendomme","Guest enquiry messages":"Gaste-navraagboodskappe","Clear all enquiries":"Vee alle navrae uit","Choose a guest enquiry":"Kies 'n gasnavraag","Select a room to read and reply.":"Kies 'n gesprek om te lees en te antwoord.","Write a reply…":"Skryf 'n antwoord…","App Developer:":"Toepassingsontwikkelaar:"}},
    st: {name:"Sesotho", map:{
      "Home":"Lehae","Find a place":"Fumana sebaka","Holiday stays":"Bolulo ba matsatsi a phomolo","My messages":"Melaetsa ea ka","How it works":"Kamoo e sebetsang kateng","Property Partner Login":"Kena joaloka Molekane oa Thepa","Find your next place":"Fumana sebaka sa hao se latelang","Where are you going?":"U ea hokae?","Property type":"Mofuta oa thepa","Stay length":"Nako ea bolulo","Maximum price (ZAR)":"Theko e phahameng (ZAR)","Guests (minimum)":"Baeti (bonyane)","Wi-Fi available":"Wi-Fi e teng","Search places":"Batla libaka","Clear filters":"Hlakola lihloela","Places worth discovering":"Libaka tse lokelang ho sibolloa","Explore places":"Sheba libaka","Find a long-term home":"Fumana lehae la nako e telele","Book a short stay":"Behela bolulo ba nako e khutšoanyane","Your messages":"Melaetsa ea hao","Conversations":"Lipuisano","Choose a conversation":"Khetha puisano","Write your message…":"Ngola molaetsa oa hao…","Send":"Romela","SEND":"ROMELA","Back to properties":"Khutlela ho thepa","Guest enquiry messages":"Melaetsa ea lipotso tsa baeti","Clear all enquiries":"Hlakola lipotso tsohle","Choose a guest enquiry":"Khetha potso ea moeti","Select a room to read and reply.":"Khetha kamore ho bala le ho araba.","Write a reply…":"Ngola karabo…","App Developer:":"Moqapi oa App:"}},
    tn: {name:"Setswana", map:{
      "Home":"Gae","Find a place":"Batla lefelo","Holiday stays":"Marobalo a malatsi a boikhutso","My messages":"Melaetsa ya me","How it works":"E dira jang","Property Partner Login":"Tsena jaaka Molekane wa Thepa","Find your next place":"Batla lefelo la gago le le latelang","Where are you going?":"O ya kae?","Property type":"Mofuta wa thoto","Stay length":"Boleele jwa bonno","Maximum price (ZAR)":"Tlhwatlhwa e e kwa godimo (ZAR)","Guests (minimum)":"Baeng (bonnye)","Wi-Fi available":"Wi-Fi e teng","Search places":"Batla mafelo","Clear filters":"Tlosa difiltara","Places worth discovering":"Mafelo a a tshwanetseng go ribololwa","Explore places":"Sekaseka mafelo","Find a long-term home":"Batla legae la nako e telele","Book a short stay":"Beakanya bonno jwa nakwana","Your messages":"Melaetsa ya gago","Conversations":"Dipuisano","Choose a conversation":"Tlhopha puisano","Write your message…":"Kwala molaetsa wa gago…","Send":"Romela","SEND":"ROMELA","Back to properties":"Boela kwa dithotong","Guest enquiry messages":"Melaetsa ya dipotso tsa baeng","Clear all enquiries":"Tlosa dipotso tsotlhe","Choose a guest enquiry":"Tlhopha potso ya moeng","Select a room to read and reply.":"Tlhopha phaposi go bala le go araba.","Write a reply…":"Kwala karabo…","App Developer:":"Motsweletsi wa App:"}}
  };
  const storageKey="rental-connect-language";
  const getLang=()=>{try{return localStorage.getItem(storageKey)||"en"}catch{return "en"}};
  const setLang=code=>{const lang=languages[code]?code:"en";try{localStorage.setItem(storageKey,lang)}catch{};document.documentElement.lang=lang==="xh"?"xh":lang==="zu"?"zu":lang==="af"?"af":lang==="st"?"st":lang==="tn"?"tn":"en";translate();};
  const originalText=new WeakMap();
  const originalAttrs=new WeakMap();
  function translate(){
    const dict=languages[getLang()].map;
    const walker=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
    let node;
    while((node=walker.nextNode())){
      if(!node.parentElement||node.parentElement.closest("script,style,textarea,input,select,option,[data-no-translate],#rc-language-control"))continue;
      if(!originalText.has(node))originalText.set(node,node.nodeValue);
      const original=originalText.get(node);
      const trimmed=original.trim();
      const translated=dict[trimmed];
      const desired=translated?original.replace(trimmed,translated):original;
      if(node.nodeValue!==desired)node.nodeValue=desired;
    }
    document.querySelectorAll("input[placeholder],textarea[placeholder],[aria-label],title").forEach(el=>{
      let saved=originalAttrs.get(el);
      if(!saved){saved={};originalAttrs.set(el,saved);}
      for(const attr of ["placeholder","aria-label","title"]){
        const current=el.getAttribute(attr);
        if(current!==null&&!Object.prototype.hasOwnProperty.call(saved,attr))saved[attr]=current;
        if(Object.prototype.hasOwnProperty.call(saved,attr)){
          const original=saved[attr];
          const desired=dict[original]||original;
          if(el.getAttribute(attr)!==desired)el.setAttribute(attr,desired);
        }
      }
    });
  }
  function mount(){
    if(document.getElementById("rc-language-control"))return;
    const wrap=document.createElement("label");wrap.id="rc-language-control";wrap.setAttribute("aria-label","Choose app language");
    wrap.style.cssText="position:fixed;right:12px;bottom:14px;z-index:99999;display:flex;align-items:center;gap:7px;padding:8px 10px;background:#07172f;color:#fff;border:1px solid #d6ad55;border-radius:12px;box-shadow:0 5px 18px #07172f33;font:700 12px Arial,sans-serif";
    const icon=document.createElement("span");icon.textContent="🌐 Language";icon.style.whiteSpace="nowrap";
    const select=document.createElement("select");select.id="rc-language-select";select.style.cssText="max-width:145px;min-height:34px;border-radius:7px;border:1px solid #d6ad55;padding:4px 7px;background:#fff;color:#07172f;font:700 12px Arial,sans-serif";
    Object.entries(languages).forEach(([code,item])=>{const option=document.createElement("option");option.value=code;option.textContent=item.name;select.append(option);});
    select.value=getLang();select.addEventListener("change",()=>setLang(select.value));wrap.append(icon,select);document.body.append(wrap);
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",()=>{mount();translate();});else{mount();translate();}
  new MutationObserver(()=>translate()).observe(document.documentElement,{childList:true,subtree:true,characterData:true});
  window.RentalConnectLanguage={get:setLang,current:getLang,translate};
})();