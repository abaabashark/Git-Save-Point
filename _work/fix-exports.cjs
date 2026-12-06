'use strict'
const fs = require('node:fs')
const path = require('node:path')
const p = path.join(__dirname, '..', 'client.js')
let s = fs.readFileSync(p, 'utf8')

const start = s.indexOf('      __test: {')
if (start < 0) throw new Error('__test block not found')
const end = s.indexOf('      },', start)
if (end < 0) throw new Error('__test end not found')

const block = `      __test: {
        DICTS, fmt, tl, buildSubTree, pruneChanged, normalizeNewFileDiff,
        laneColor, lanePath, heatScale, reachableCommits, collapseRuns, visibleLayout,
        CONFLICT_LINE_RE, isConflictLine, DiffLines,
        GG_CSS, GG_GRAPH_CSS, GG_P3_CSS, GG_MAP_CSS,
        ROW_H, LANE_W, LANE_COLORS, bannerLayout,
        Shield, SaveCard, HeatStrip, CommitGraph, graphKnob, SaveDrawer, ComparePanel,
        stores, API_PATH, api, storeFor, makeApi, refreshSnapshot, watchLoop, sleep,
        DiagnoseButton,
`
s = s.slice(0, start) + block + s.slice(end)
fs.writeFileSync(p, s, 'utf8')
console.log('__test block cleaned')
