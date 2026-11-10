import json
import re

index_html = open('web/index.html', 'r', encoding='utf-8').read()
login_html = open('web/login.html', 'r', encoding='utf-8').read()
settings_html = open('web/settings.html', 'r', encoding='utf-8').read()
styles_css = open('web/styles.css', 'r', encoding='utf-8').read()
app_js = open('web/app.js', 'r', encoding='utf-8').read()
settings_js = open('web/settings.js', 'r', encoding='utf-8').read()

files = {
    '/': (index_html, 'text/html; charset=utf-8'),
    '/index.html': (index_html, 'text/html; charset=utf-8'),
    '/login': (login_html, 'text/html; charset=utf-8'),
    '/login.html': (login_html, 'text/html; charset=utf-8'),
    '/settings': (settings_html, 'text/html; charset=utf-8'),
    '/settings.html': (settings_html, 'text/html; charset=utf-8'),
    '/styles.css': (styles_css, 'text/css; charset=utf-8'),
    '/app.js': (app_js, 'application/javascript; charset=utf-8'),
    '/settings.js': (settings_js, 'application/javascript; charset=utf-8')
}

js_files = []
for k, (content, mime) in files.items():
    js_files.append(f'  {json.dumps(k)}: {{ content: {json.dumps(content)}, type: {json.dumps(mime)} }}')

files_obj = '{\n' + ',\n'.join(js_files) + '\n}'

functions_code = open('functions/api/[[path]].js', 'r', encoding='utf-8').read()

# Replace "export async function onRequest" with "async function handlePagesApiRequest"
functions_code = re.sub(r'export\s+async\s+function\s+onRequest\(context\)', 'async function handlePagesApiRequest(context)', functions_code)

worker_code = f"""const STATIC_FILES = {files_obj};

{functions_code}

export default {{
  async fetch(request, env) {{
    const url = new URL(request.url);
    const path = url.pathname;

    try {{
      // 1. Auth check for Static HTML
      const isHtmlRequest = ["", "/", "/settings", "/index.html", "/settings.html"].includes(path);
      const isApiRequest = path.startsWith("/api/");
      const authenticated = await isAuth(request, env);

      if ((isHtmlRequest || isApiRequest) && path !== "/api/login" && path !== "/api/login/challenge" && path !== "/api/captcha" && !path.startsWith("/api/builders/report") && path !== "/api/builders/digest/run" && path !== "/api/internal/translate") {{
        if (!authenticated) {{
          if (isApiRequest) {{
            return jsonResponse({{ error: "Unauthorized" }}, 401);
          }} else {{
            return Response.redirect(`${{url.origin}}/login`, 302);
          }}
        }}
      }}

      if (path === "/login" && authenticated) {{
        return Response.redirect(`${{url.origin}}/`, 302);
      }}

      // 2. Static File Serving
      if (!isApiRequest) {{
        const file = STATIC_FILES[path] || STATIC_FILES['/' + path.replace(/^\\//, '')];
        if (file) {{
          return new Response(file.content, {{
            headers: {{
              'Content-Type': file.type,
              'Cache-Control': 'no-cache',
              ...SECURITY_HEADERS
            }}
          }});
        }}
      }}

      // 3. Delegate to API Request Handler
      return handlePagesApiRequest({{ request, env }});
    }} catch (err) {{
      return jsonResponse({{ error: `Server error: ${{err.message}}` }}, 500);
    }}
  }},

  async scheduled(event, env, ctx) {{
    ctx.waitUntil(handleScheduledTasks(env));
  }}
}};
"""

with open('worker/index.js', 'w', encoding='utf-8') as f:
    f.write(worker_code)

print('Generated worker/index.js successfully from functions/api/[[path]].js!')
