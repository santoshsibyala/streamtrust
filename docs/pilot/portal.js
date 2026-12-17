for(const block of document.querySelectorAll('pre')){
  const source=block.textContent.trim();
  const button=document.createElement('button');
  button.className='copy';
  button.textContent='Copy';
  button.onclick=async()=>{
    try{await navigator.clipboard.writeText(source);button.textContent='Copied'}
    catch{const range=document.createRange();range.selectNodeContents(block.querySelector('code')||block.lastChild);const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);button.textContent='Selected — copy manually'}
    setTimeout(()=>button.textContent='Copy',2500)
  };
  block.prepend(button);
}
