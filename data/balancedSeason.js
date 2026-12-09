'use strict';
// Maximum equal home-and-away fixture cycles, capped at 38 league matches per team.
// For N managers, each cycle is 2*(N-1) games per manager.
function homeAwayCycles(n){
 if(!Number.isInteger(n)||n<2||n>20)throw new Error('Balanced seasons require 2–20 managers.');
 return Math.floor(38/(2*(n-1)));
}
function gamesPerTeam(n){return 2*(n-1)*homeAwayCycles(n);}
module.exports={homeAwayCycles,gamesPerTeam};
