// Quotation preview: the print button (no inline scripts allowed by the page's security policy).
// In the IN IDEA staff app (Android) the app prints it as A4 / "Save as PDF"; from the preview frame, this page alone.
document.getElementById('printBtn').addEventListener('click', () => {
  const app = window.INIApp;
  if (app && window.top !== window) app.printUrl(location.href, document.title);
  else if (app) app.print(document.title);
  else window.print();
});
