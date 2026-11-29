import { describe, expect, it } from "vitest";
import { run } from "./index";

const opts = { bullet: "-", keepLinks: true, keepImages: true };

describe("html-to-markdown regressions", () => {
  it("keeps the start number of an ordered list", () => {
    expect(run('<ol start="3"><li>three</li><li>four</li></ol>', opts)).toBe("3. three\n4. four\n");
    expect(run("<ol><li>one</li><li>two</li></ol>", opts)).toBe("1. one\n2. two\n");
  });

  it("drops script and data link targets but keeps the text", () => {
    expect(run('<p><a href="javascript:alert(1)">js</a></p>', opts)).toBe("js\n");
    expect(run('<p><a href=" JavaScript:alert(1)">js</a></p>', opts)).toBe("js\n");
    expect(run('<p><a href="data:text/html,x">d</a></p>', opts)).toBe("d\n");
    expect(run('<p><a href="vbscript:x">v</a></p>', opts)).toBe("v\n");
  });

  it("leaves ordinary links alone", () => {
    expect(run('<p><a href="https://example.com/a">ok</a></p>', opts)).toBe(
      "[ok](https://example.com/a)\n",
    );
    expect(run('<p><a href="mailto:a@example.com">mail</a></p>', opts)).toBe(
      "[mail](mailto:a@example.com)\n",
    );
  });

  it("does not leak the table plugin's wrapper class", () => {
    const out = run("<table><tr><td>a<br>b</td><td><ul><li>x</li></ul></td></tr></table>", opts);
    expect(out).not.toContain("joplin-table-wrapper");
    expect(out).toContain("<table>");
  });

  it("puts one space after a task list box", () => {
    const out = run(
      '<ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> todo</li></ul>',
      opts,
    );
    expect(out).toContain("- [x] done");
    expect(out).toContain("- [ ] todo");
  });
});
