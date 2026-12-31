"""Joins web/ into the single page that is built into the program."""
import re, sys
r = lambda n: open('web/' + n, encoding='utf8').read()
h = r('index.html')
h = re.sub(r'<link rel="stylesheet" href="([^"]+)">', lambda m: '<style>\n' + r(m[1]) + '</style>', h)
h = re.sub(r'<script src="([^"]+)"></script>', lambda m: '<script>\n' + r(m[1]) + '</script>', h)
h = h.replace('%VERSION%', sys.argv[2])
assert h.count('</script>') == 6 and 'src="' not in h.split('<script>')[0]
open(sys.argv[1], 'w', encoding='utf8').write(h)
