/* Confirmed historical attribution, without altering frozen registration journal. */
(function(g) {
  const history = {
  "146": {
    "at": "2026-12-26T21:15:13Z",
    "commit": "d774b3f"
  },
  "147": {
    "at": "2026-12-26T23:13:43Z",
    "commit": "0aa360e"
  },
  "150": {
    "at": "2026-12-26T23:41:24Z",
    "commit": "8f18486"
  },
  "151": {
    "at": "2026-12-27T00:13:30Z",
    "commit": "6d52ab7"
  },
  "152": {
    "at": "2026-12-27T00:17:57Z",
    "commit": "66a4cdf"
  },
  "153": {
    "at": "2026-12-27T00:23:00Z",
    "commit": "5eef34b"
  },
  "154": {
    "at": "2026-12-27T00:30:48Z",
    "commit": "1869ff4"
  },
  "156": {
    "at": "2026-12-27T00:40:25Z",
    "commit": "a430c78"
  },
  "166": {
    "at": "2026-12-27T02:32:58Z",
    "commit": "8965138"
  },
  "168": {
    "at": "2026-12-27T02:41:03Z",
    "commit": "c097859"
  }
};
  const allowed = new Set(["Дот","Claude","Gemini","Antigravity"]);
  function resolve(e) {
    if(e.action !== "release" || e.section !== "site" || e.user_id) return null;
    const v = String(e.row_id || "").match(/^v([0-9]+)$/), h = v && history[v[1]];
    const d = e.new_data || {};
    if(h && Number.isFinite(Date.parse(e.at)) && Date.parse(e.at) === Date.parse(h.at))
      return {name:"Дот", evidence:h.commit, original:e.user_name, corrected:e.user_name !== "Дот"};
    if(allowed.has(d.author) && e.user_name === d.author)
      return {name:d.author,evidence:/^[0-9a-f]{7,40}$/.test(d.author_commit||"")?d.author_commit:null,corrected:false};
    return null;
  }
  g.adonaiReleaseAuthor = resolve;
})(typeof window !== "undefined" ? window : globalThis);
