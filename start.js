#!/usr/bin/env node
"use strict";

// server.js uses window.setTimeout in its shutdown hook; provide that host timer
// here so `npm start` exits cleanly on SIGINT and SIGTERM.
global.window = { setTimeout };

require("./server.js");
