#!/usr/bin/env python3
"""Roda a sonda (tools/engines-probe.js) no WebKit (WebKitGTK, o motor do Safari e de todo navegador
do iPhone e do iPad), numa janela fora da tela. Chamado por tools/engines.js:

  python3 tools/webkit-probe.py URL LARGURA ALTURA SONDA.js CAPTURA.png [mobile]

Imprime as mensagens do console e, no fim, uma linha "RESULT:" com o JSON da sonda.
"""
import sys
import gi
gi.require_version('Gtk', '3.0')
gi.require_version('WebKit2', '4.1')
from gi.repository import Gtk, GLib, WebKit2  # noqa: E402

url, width, height, probe_path, shot = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4], sys.argv[5]
mobile = len(sys.argv) > 6 and sys.argv[6] == 'mobile'
probe = open(probe_path, encoding='utf-8').read()

window = Gtk.OffscreenWindow()
window.set_default_size(width, height)
view = WebKit2.WebView()
settings = view.get_settings()
settings.set_enable_write_console_messages_to_stdout(True)
settings.set_enable_developer_extras(True)
if mobile:
    # como o Safari do iPhone se apresenta: o app não decide nada pelo user agent, mas fica registrado
    settings.set_user_agent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')
view.set_size_request(width, height)
window.add(view)
window.show_all()
done = {'loaded': False}


def finish(code=0):
    Gtk.main_quit()
    sys.exit(code)


def on_snapshot(source, result):
    try:
        view.get_snapshot_finish(result).write_to_png(shot)
    except Exception as err:  # captura é só para olhar; o resultado vale sem ela
        print(f'captura falhou: {err}', flush=True)
    finish()


def on_probe(source, result):
    try:
        value = view.call_async_javascript_function_finish(result)
        print('RESULT:' + value.to_string(), flush=True)
    except Exception as err:
        print('RESULT:' + '{"fatal": %r}' % str(err), flush=True)
    view.get_snapshot(WebKit2.SnapshotRegion.VISIBLE, WebKit2.SnapshotOptions.NONE, None, on_snapshot)


def run_probe():
    view.call_async_javascript_function(probe, -1, None, None, None, None, on_probe)
    return False


def on_load(v, event):
    if event == WebKit2.LoadEvent.FINISHED and not done['loaded']:
        done['loaded'] = True
        GLib.timeout_add(1500, run_probe)


view.connect('load-changed', on_load)
GLib.timeout_add_seconds(120, lambda: (print('RESULT:{"fatal": "tempo esgotado"}', flush=True), finish(1)))
view.load_uri(url)
Gtk.main()
