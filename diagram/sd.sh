#!/bin/bash

# created: 2024-06-20
# updated: 2024-06-25

# symmetric diagram(s)
#
# ./sd.sh 36
#

dm=$(sed $1'q;d' sd.data) # read $1th diagram's metadata from data file
r=$(echo $dm | awk -v N=1 '{print $N}') # rows
c=$(echo $dm | awk -v N=2 '{print $N}') # columns
d=$(echo $dm | awk -v N=3 '{print $N}') # diagram itself
let "rc=r*c" # diagram linear-size

# draw diagram in text mode...
HTML="<!DOCTYPE html>
<title>...</title>
<meta charset='UTF-8'>
<style>
td{width:24px;height:24px;text-align:center;border:1px solid #000;}
.c0{background-color:#fff;}
.c1{background-color:#666;}
</style>
<table><tr>";
j=0
while printf "%s%n" "${d:j:1}" xx; do
	if [[ ${d:j:1} = "x" ]]; then
		HTML=$HTML"<td class='c1'>&nbsp;</td>"
	else
		HTML=$HTML"<td class='c0'>&nbsp;</td>"
	fi
	((j++))
	((xx)) && printf " " || break
	if [[ $j -lt $rc ]] && [[ $(($j % $c)) -eq 0 ]]; then
		printf "\n"
		HTML=$HTML"</tr><tr>"
	fi
	if [[ $j -eq $rc ]]; then
		HTML=$HTML"</tr>"
		break
	fi
done
HTML=$HTML"</table>";
echo $HTML > sd.html # ... and save it as HTML

