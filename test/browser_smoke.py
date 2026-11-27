"""Optional real-browser workflow check. Uses its own temporary DB, never the preview DB.
Requires Python + playwright, and either Chromium installed by Playwright or CHROME_PATH.
"""
import argparse
import json
import os
from pathlib import Path
import secrets
import shutil
import signal
import socket
import subprocess
import tempfile
import time
import urllib.request

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def run(live=False, worker=False, pages=False):
    tmdb_id, title, original = '157336', '星际穿越', 'Interstellar'
    request_note = '想看原声版，优先考虑保留完整片尾字幕的版本。' * 3
    with tempfile.TemporaryDirectory(prefix='yingdan-browser-') as data:
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = str(sock.getsockname()[1])
        base = f'http://127.0.0.1:{port}'
        password = ' 🎬#' + secrets.token_urlsafe(240) + ' '  # Deliberately longer than 256, with significant spaces.
        env = dict(os.environ, NODE_ENV='test', DEMO_DATA='false', DATA_DIR=data, HOST='127.0.0.1', PORT=port,
                   ADMIN_PASSWORD=password, PUBLIC_ORIGIN=base, TRUSTED_PROXY_IP='')
        if not live:
            env.update(TMDB_READ_TOKEN='', TMDB_API_KEY='')
        cmd = [shutil.which('node'), 'server.mjs']
        cloudflare = worker or pages
        if cloudflare:
            env.update(CI='true', WRANGLER_SEND_METRICS='false')
            cli = [shutil.which('node'), str(ROOT / 'node_modules/wrangler/bin/wrangler.js')]
            if pages:
                subprocess.run([shutil.which('node'), str(ROOT / 'platforms/pages/build.mjs')], cwd=ROOT, check=True)
            test_vars = Path(data) / 'test.env'
            test_vars.write_text(f'LOCAL_PREVIEW=1\nADMIN_PASSWORD="{password}"\nPUBLIC_ORIGIN={base}\n' +
                                 ('' if live else 'TMDB_READ_TOKEN=\nTMDB_API_KEY=\n'), encoding='utf-8')
            flags = ['--persist-to', str(Path(data) / 'state')]
            if pages: flags += ['--cwd', str(ROOT / 'platforms/pages')]
            if live and (ROOT / '.env').exists(): flags += ['--env-file', str(ROOT / '.env')]
            flags += ['--env-file', str(test_vars)]
            subprocess.run(cli + ['d1', 'migrations', 'apply', 'DB', '--local'] + flags, env=env, cwd=ROOT,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
            command = ['pages', 'dev'] if pages else ['dev', '--local']
            if pages:
                # Pages dev reads its project secrets separately from Worker --env-file. Only the
                # disposable fixture password and non-secret controls belong on this command line.
                command += ['--binding', 'LOCAL_PREVIEW=1', '--binding', 'PUBLIC_ORIGIN=' + base,
                            '--binding', 'ADMIN_PASSWORD=' + password]
                if not live: command += ['--binding', 'TMDB_READ_TOKEN=', '--binding', 'TMDB_API_KEY=']
            cmd = cli + command + ['--ip', '127.0.0.1', '--port', port, '--inspector-port', '0'] + flags
        proc = subprocess.Popen(cmd, env=env, cwd=ROOT, start_new_session=(cloudflare and os.name != 'nt'),
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            for _ in range(180):
                if proc.poll() is not None:
                    raise RuntimeError('Temporary test server could not start')
                try:
                    with urllib.request.urlopen(base + '/api/health', timeout=1) as res:
                        assert json.load(res)['ok']
                    break
                except OSError:
                    time.sleep(.1)
            with sync_playwright() as pw:
                browser = pw.chromium.launch(executable_path=os.environ.get('CHROME_PATH') or None)
                visitor = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
                page = visitor.new_page()
                errors = []
                page.on('pageerror', lambda err: errors.append(str(err)))
                page.goto(base)
                expect(page.get_by_role('heading', name='还没有求片')).to_be_visible()
                query = page.get_by_role('searchbox', name='搜索已有求片', exact=True)
                add = page.get_by_role('button', name='添加求片', exact=True)
                masthead = page.get_by_role('banner')
                expect(masthead.get_by_role('heading', level=1)).to_have_text('求片广场')
                expect(masthead.get_by_role('link', name='求片广场', exact=True)).to_have_attribute('href', '/')
                expect(masthead).not_to_contain_text('映单')
                expect(page.get_by_role('searchbox')).to_have_count(1)
                expect(add).to_have_count(1)
                expect(add).to_have_text('添加求片')
                hint = add.get_attribute('title') or ''
                assert 'ctrl' not in hint.lower() and '⌘' not in hint
                for width in (1440, 768, 390, 320):
                    page.set_viewport_size({'width': width, 'height': 900})
                    a, b = query.bounding_box(), add.bounding_box()
                    assert a and b and b['height'] >= 44 and abs(a['y'] + a['height']/2 - b['y'] - b['height']/2) < 1, (width, a, b)
                    assert a['width'] >= 100 and b['x'] >= a['x'] + a['width'] and page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                page.set_viewport_size({'width': 1440, 'height': 900})
                query.fill(title)
                with page.expect_response(lambda r: '/api/search?q=' in r.url) as lookup:
                    add.click()
                expect(page.get_by_role('searchbox', name='搜索 TMDB 影片')).to_have_value(title)
                source = lookup.value.json()['source']
                assert source == ('tmdb' if live else 'sample'), source
                print('Search source:', source)
                match = page.locator('.match').filter(has_text=f'TMDB #{tmdb_id}')
                expect(match.locator('strong')).to_have_text(title)
                expect(match.locator('.original')).to_have_text(original)
                match.click()
                expect(page.locator('.title-object h3')).to_have_text(title)
                page.get_by_label('昵称').fill('浏览器验收')
                page.get_by_label('求片备注').fill(request_note)
                page.get_by_role('button', name='确认提交').click()
                expect(page.locator('dialog[open]')).to_contain_text('求片已提交')
                expect(page.locator('dialog[open] .badge')).to_have_text('待处理')
                expect(page.locator('dialog[open] .request-note')).to_have_text(request_note)
                page.get_by_role('button', name='关闭弹窗').click()
                expect(query).to_have_value('')
                query.fill('不匹配的片名'); query.press('Enter')
                expect(page.get_by_role('heading', name='没有符合条件的求片')).to_be_visible()
                page.get_by_role('button', name='清除筛选').click()
                expect(query).to_have_value('')
                expect(page.locator('.movie-card')).to_have_count(1)
                expect(page.locator('.movie-card .title-button')).to_have_text(title)
                expect(page.locator('.card-original')).to_have_text(original)
                expect(page.locator('.card-note')).to_have_text(request_note)
                page.set_viewport_size({'width': 320, 'height': 844})
                page.get_by_label('影视类型', exact=True).select_option('series')
                expect(page.get_by_role('heading', name='没有符合条件的求片')).to_be_visible()
                page.set_viewport_size({'width': 1440, 'height': 900})
                expect(page.get_by_role('button', name='剧集', exact=True)).to_have_attribute('aria-pressed', 'true')
                page.get_by_role('button', name='清除筛选').click()
                own_nudge = page.get_by_role('button', name='催促', exact=True)
                expect(own_nudge).to_be_enabled()
                expect(page.locator('.movie-card .nudge-count')).to_have_count(0)
                own_nudge.click()
                expect(page.locator('.movie-card .nudge-count')).to_have_text('1人催促')
                page.reload()
                expect(page.get_by_role('button', name='已催促', exact=True)).to_be_disabled()
                expect(page.locator('.nudge-count')).to_have_text('1人催促')
                # The submitter is not pre-counted; another visitor can also nudge, independently of support.
                other = browser.new_context(viewport={'width': 390, 'height': 844}, locale='zh-CN')
                mobile = other.new_page()
                mobile.on('pageerror', lambda err: errors.append(str(err)))
                mobile.goto(base)
                expect(mobile.locator('.movie-card .nudge-count')).to_have_text('1人催促')
                mobile.get_by_role('button', name='催促', exact=True).click()
                expect(mobile.locator('#toast')).to_have_text('已记录催促，2人催促')
                expect(mobile.locator('.movie-card .nudge-count')).to_have_text('2人催促')
                expect(mobile.get_by_role('button', name='已催促', exact=True)).to_be_disabled()
                tmdb_link = f'https://www.themoviedb.org/movie/{tmdb_id}-interstellar?language=zh-CN'
                mobile.get_by_role('searchbox', name='搜索已有求片').fill(tmdb_link)
                mobile.keyboard.press('Control+k')
                expect(mobile.get_by_role('searchbox', name='搜索 TMDB 影片')).to_have_value(tmdb_link)
                mobile.locator('.match').filter(has_text='已求片').click()
                mobile.get_by_role('dialog').get_by_role('button', name='同求 · 1', exact=True).click()
                expect(mobile.get_by_role('dialog').get_by_role('button', name='已想看 · 2')).to_be_disabled()
                mobile.get_by_role('button', name='关闭弹窗').click()
                assert mobile.evaluate('document.documentElement.scrollWidth <= innerWidth')
                # Actual UI login, update, logout, then verify the result from the public site.
                page.get_by_role('link', name='管理后台').click()
                password_box = page.get_by_label('管理员密码', exact=True)
                group = page.locator('.password-field')
                reveal = group.get_by_role('button')
                password_box.fill('界面测试' * 40)
                for width in (1440, 768, 390, 320):
                    page.set_viewport_size({'width': width, 'height': 900})
                    password_box.focus()
                    assert group.evaluate('''g => {
                        const i = g.querySelector('input'), field = g.getBoundingClientRect();
                        const a = i.getBoundingClientRect(), b = g.querySelector('button').getBoundingClientRect();
                        return getComputedStyle(g).outlineStyle === 'solid' && getComputedStyle(i).outlineStyle === 'none'
                            && Math.abs(b.right - (field.right - g.clientLeft)) < 1 && Math.abs(a.right - b.left) < 1
                            && Math.abs(a.top - b.top) < 1 && Math.abs(a.bottom - b.bottom) < 1
                            && b.width >= 44 && b.height >= 44 && g.scrollWidth <= g.clientWidth;
                    }'''), width
                password_box.press('Tab')
                expect(reveal).to_be_focused()
                expect(reveal).to_have_css('outline-style', 'solid')
                reveal.press('Space')
                expect(reveal).to_have_text('隐藏')
                expect(password_box).to_have_attribute('type', 'text')
                reveal.press('Enter')
                expect(reveal).to_have_text('显示')
                expect(password_box).to_have_attribute('type', 'password')
                expect(password_box).to_have_value('界面测试' * 40)
                page.set_viewport_size({'width': 1440, 'height': 900})
                password_box.fill(password)
                page.get_by_role('button', name='登录后台').click()
                expect(page.get_by_role('searchbox', name='搜索已有求片')).to_be_visible()
                expect(page.get_by_role('button', name='添加求片')).to_have_count(0)
                expect(page.locator('.admin-title .table-meta')).to_contain_text('2人催促')
                page.get_by_role('button', name=f'处理《{title}》').click()
                status = page.get_by_label('处理状态', exact=True)
                expect(status.locator('option')).to_have_text(['待处理', '已完成', '已丢弃'])
                for key, label, note in [('completed', '已完成', '已核对原声版。'), ('discarded', '已丢弃', '更正：此版本不符。')]:
                    status.select_option(key)
                    page.get_by_label('处理说明').fill(note)
                    page.get_by_role('button', name='保存更新').click()
                    expect(page.locator('dialog[open] .badge')).to_have_text(label)
                    expect(page.locator('.history li').first).to_contain_text(note)
                page.get_by_role('button', name='关闭弹窗').click()
                page.get_by_role('button', name='退出登录').click()
                expect(page.get_by_role('heading', name='管理员登录')).to_be_visible()
                mobile.reload()
                mobile_filter = mobile.get_by_label('求片状态', exact=True)
                expect(mobile_filter.locator('option')).to_have_text(['全部求片 (1)', '待处理 (0)', '已完成 (0)', '已丢弃 (1)'])
                mobile_filter.select_option('discarded')
                expect(mobile.locator('.movie-card .badge')).to_have_text('已丢弃')
                expect(mobile.locator('.movie-card .nudge-btn')).to_be_disabled()
                expect(mobile.locator('.movie-card .nudge-count')).to_have_text('2人催促')
                mobile.get_by_role('button', name=f'查看《{title}》的处理进度').click()
                expect(mobile.locator('.history li').first).to_contain_text('更正：此版本不符。')
                expect(mobile.locator('.history li').nth(1)).to_contain_text('已核对原声版。')
                # An empty note must render no row in either the card or the detail dialog.
                blank = page.request.post(base + '/api/requests', data={'movieKey': 'movie:129', 'note': '  '}, headers={'Origin': base})
                assert blank.status == 201
                mobile.goto(base)
                card = mobile.locator(f'.movie-card[data-id="{blank.json()["id"]}"]')
                expect(card.get_by_role('button', name='催促', exact=True)).to_be_enabled()
                expect(card.locator('.nudge-count')).to_have_count(0)
                expect(card.locator('.card-note')).to_have_count(0)
                # Mixed notes/statuses must not affect card size or the footer baseline across rows.
                expect(mobile.locator('.movie-card')).to_have_count(2)
                for width in (1440, 768, 390, 320):
                    mobile.set_viewport_size({'width': width, 'height': 844})
                    bounds = mobile.locator('.movie-card').evaluate_all('''cards => cards.map(c => {
                        const r = c.getBoundingClientRect(), f = c.querySelector('.card-footer').getBoundingClientRect();
                        return [r.width, r.height, f.top - r.top];
                    })''')
                    assert all(max(values) - min(values) <= 1 for values in zip(*bounds)), (width, bounds)
                    assert mobile.locator('.card-note > span').evaluate('s => s.scrollWidth > s.clientWidth')
                    assert mobile.evaluate('document.documentElement.scrollWidth <= innerWidth')
                card.locator('.progress-btn').click()
                expect(mobile.locator('dialog[open] .badge')).to_have_text('待处理')
                expect(mobile.locator('dialog[open] .request-note')).to_have_count(0)
                assert not errors, errors
                browser.close()
            print('PASS: submit, zero/one/two nudges, independent support, duplicate handling, admin update and mobile card layout')
        finally:
            if cloudflare and proc.poll() is None:
                if os.name == 'nt':
                    subprocess.run(['taskkill', '/T', '/F', '/PID', str(proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                else:
                    os.killpg(proc.pid, signal.SIGTERM)
            elif proc.poll() is None:
                proc.terminate()
            proc.wait(timeout=10)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--live', action='store_true', help='require actual TMDB credentials and live responses')
    runtime = parser.add_mutually_exclusive_group()
    runtime.add_argument('--worker', action='store_true', help='use the actual local Worker + isolated D1')
    runtime.add_argument('--pages', action='store_true', help='use the actual local Pages Functions + assets + isolated D1')
    args = parser.parse_args()
    run(args.live, args.worker, args.pages)
