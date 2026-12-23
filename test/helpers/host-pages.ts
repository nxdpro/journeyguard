/** What visitors get when the web host shows a page of its own in place of a site. All of them come with 200 OK. */

/** cPanel, as it is sent when an account is suspended. */
export const SUSPENDED =
  '<!DOCTYPE html><html><head><title>Account Suspended</title></head><body><div class="container"><h1><i class="fas fa-exclamation-triangle"></i> Account Suspended</h1><p>This Account has been suspended. <a href="mailto:webmaster@shop.example">Contact your hosting provider</a> for more information.</p></div></body></html>';

export const HOST_PAGES: Record<string, string> = {
  'a suspended account': SUSPENDED,
  nginx:
    '<!DOCTYPE html><html><head><title>Welcome to nginx!</title></head><body><h1>Welcome to nginx!</h1><p>If you see this page, the nginx web server is successfully installed and working. Further configuration is required.</p><p><em>Thank you for using nginx.</em></p></body></html>',
  'Apache on Ubuntu': `<!DOCTYPE html><html><head><title>Apache2 Ubuntu Default Page: It works</title></head><body><div class="page_header"><span>Ubuntu</span> <div>It works!</div></div><p>${'This is the default welcome page used to test the correct operation of the Apache2 server after installation on Ubuntu systems. '.repeat(20)}</p></body></html>`,
  'Apache itself': '<html><body><h1>It works!</h1></body></html>',
  'the test page of Red Hat and its relatives': `<!doctype html><html><head><title>Test Page for the HTTP Server on Rocky Linux</title></head><body><h1>HTTP Server <strong>Test Page</strong></h1><p>${'This page is used to test the proper operation of an HTTP server after it has been installed. '.repeat(20)}</p></body></html>`,
  'nginx of a Linux distribution':
    '<!DOCTYPE html><html><head><title>Test Page for the Nginx HTTP Server on Fedora</title></head><body><h1>Welcome to <strong>nginx</strong> on Fedora!</h1></body></html>',
  IIS: '<!DOCTYPE html><html><head><title>IIS7</title></head><body><div id="container"><a href="https://go.example/"><img src="welcome.png" alt="IIS7" width="571" height="411"></a></div></body></html>',
  HestiaCP: '<!DOCTYPE html><html><head><title>Success! Your new web server is ready to use.</title></head><body><h1>Success! Your new web server is ready to use.</h1></body></html>',
  'a parked domain': '<!DOCTYPE html><html><head><title>Parked Domain name on Hostinger DNS system</title></head><body><h2>Happy to see your domain here!</h2></body></html>',
  'a suspended account in Spanish': '<html><head><title>shop.example</title></head><body><h1>Cuenta suspendida</h1><p>Contacte con su proveedor.</p></body></html>',
  'an empty folder': '<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 3.2 Final//EN"><html><head><title>Index of /</title></head><body><h1>Index of /</h1><table><tr><th>Name</th><th>Last modified</th></tr><tr><td><a href="cgi-bin/">cgi-bin/</a></td><td>2026-12-01 10:00</td></tr></table></body></html>',
  'an expired domain': '<html><head><title>shop.example</title></head><body><h1>This domain has expired.</h1><p>If you are the owner, renew it at your registrar.</p></body></html>',
};
