// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { htmlToMarkdown, markdownForPaste } from './htmlToMarkdown'

describe('htmlToMarkdown', () => {
  it('converts headings, paragraphs, and emphasis', () => {
    expect(htmlToMarkdown('<h1>Plan</h1><p>A <strong>bold</strong>, <em>quiet</em> and <s>old</s> <code>x = 1</code> idea.</p><p>Next</p>')).toBe(
      '# Plan\n\nA **bold**, *quiet* and ~~old~~ `x = 1` idea.\n\nNext',
    )
  })

  it('keeps spaces outside the marks and joins touching ones', () => {
    expect(htmlToMarkdown('<p>a<b> b </b>c <b>d</b><b>e</b> <b>f <i>g</i></b></p>')).toBe('a **b** c **de** **f *g***')
  })

  it('writes links, and leaves bare or unsafe ones as text', () => {
    expect(htmlToMarkdown('<a href="https://a.com/x">site</a> <a href="https://a.com/">https://a.com</a> <a href="javascript:alert(1)">no</a>')).toBe(
      '[site](https://a.com/x) https://a.com no',
    )
    expect(htmlToMarkdown('<a href="https://a.com/x_(y)"><b>site</b></a>')).toBe('[**site**](https://a.com/x_%28y%29)')
  })

  it('nests lists under their item', () => {
    expect(htmlToMarkdown('<ul><li>a<ul><li>b</li></ul></li><li><p>c</p></li></ul><ol start="3"><li>d<ol><li>e</li></ol></li><li>f</li></ol>')).toBe(
      '- a\n  - b\n- c\n\n3. d\n   1. e\n4. f',
    )
  })

  it('reads checkboxes', () => {
    expect(htmlToMarkdown('<ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> to do</li></ul>')).toBe('- [x] done\n- [ ] to do')
    expect(htmlToMarkdown('<ul><li role="checkbox" aria-checked="true"><p>done</p></li></ul>')).toBe('- [x] done')
  })

  it('handles Google Docs', () => {
    const html =
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><h2 dir="ltr"><span style="font-weight:700;white-space:pre-wrap;">Goals</span></h2>' +
      '<p dir="ltr"><span style="font-weight:400;white-space:pre-wrap;">Ship </span><span style="font-weight:700;white-space:pre-wrap;">soon</span></p><br />' +
      '<ul><li dir="ltr" aria-level="1"><p role="presentation"><span>one</span></p></li><ul><li dir="ltr" aria-level="2"><p role="presentation"><span style="font-style:italic">two</span></p></li></ul></ul></b>'
    expect(htmlToMarkdown(html)).toBe('## Goals\n\nShip **soon**\n\n- one\n  - *two*')
  })

  it('handles Word lists', () => {
    const item = (level: number, marker: string, text: string) =>
      `<p class=MsoListParagraph style='mso-list:l0 level${level} lfo1'><![if !supportLists]><span style='mso-list:Ignore'>${marker}<span>&nbsp;&nbsp;</span></span><![endif]>${text}</p>`
    expect(htmlToMarkdown(item(1, '1.', 'one') + item(2, '·', 'two') + '<p class=MsoNormal>after</p>')).toBe('1. one\n   - two\n\nafter')
  })

  it('keeps code blocks as written', () => {
    expect(htmlToMarkdown('<pre><code class="language-ts">if (a) {\n  b()\n}\n</code></pre>')).toBe('```ts\nif (a) {\n  b()\n}\n```')
    expect(htmlToMarkdown('<pre>a<br>```</pre>')).toBe('````\na\n```\n````')
  })

  it('writes quotes and tables', () => {
    expect(htmlToMarkdown('<blockquote><p>a</p><p>b</p></blockquote>')).toBe('> a\n>\n> b')
    expect(htmlToMarkdown('<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>x|y</td></tr></table>')).toBe('| A | B |\n| --- | --- |\n| 1 | x\\|y |')
  })

  it('unwraps layout tables', () => {
    expect(htmlToMarkdown('<table><tr><td><p>one</p><p>two</p></td></tr></table>')).toBe('one\n\ntwo')
  })

  it('keeps lines written as divs together', () => {
    expect(htmlToMarkdown('<div>a</div><div>b</div><div><br></div><div><b>c</b></div>')).toBe('a\nb\n\n**c**')
  })

  it('leaves out scripts, hidden parts, and embedded images', () => {
    expect(htmlToMarkdown('<style>p{}</style><p>a<span aria-hidden="true">#</span><img alt="chart" src="data:image/png;base64,AAAA"></p><script>x</script>')).toBe('achart')
    expect(htmlToMarkdown('<img alt="Logo" src="https://a.com/l.png">')).toBe('![Logo](https://a.com/l.png)')
  })
})

describe('markdownForPaste', () => {
  it('prefers the plain text when the HTML adds nothing', () => {
    expect(markdownForPaste('<div><span style="color:red">const</span> a = 1;</div><div>  b()</div>', 'const a = 1;\n  b()')).toBeNull()
    expect(markdownForPaste('<p>one</p><p>two</p>', 'one\ntwo')).toBeNull()
  })

  it('uses the HTML when it carries formatting', () => {
    expect(markdownForPaste('<ul><li>a</li><li>b</li></ul>', 'a\nb')).toBe('- a\n- b')
  })
})
