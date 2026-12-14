#!/usr/bin/env node
'use strict';

const { main } = require('./src/cli');

main(process.argv.slice(2)).catch(error => {
    console.error(error && error.stack ? error.stack : error);
    process.exitCode = 1;
});
