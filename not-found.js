const siteRoot=location.hostname.endsWith('github.io')?'/FieldConnect/':'/';
document.getElementById('home').href=siteRoot;
for(const link of document.querySelectorAll('link[data-site-icon]')){
  link.href=siteRoot+link.dataset.siteIcon+'?v=1';
}
