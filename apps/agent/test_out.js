
                    let timelineBar = '<div class="timeline-bar">';
                    if (emp.timelineSegments && emp.timelineSegments.length > 0) {
                        emp.timelineSegments.forEach(seg => {
                            timelineBar += '<div class="timeline-segment ' + seg.type + '" style="width: ' + seg.width + '%;"' +
                                ' onmouseenter="showTooltip(event, \'' + seg.title.replace(/'/g, "\\\'") + '\')"' +
                                ' onmouseleave="hideTooltip()"' +
                                '></div>';
                        });
                    } else {
                        timelineBar += '<div class="timeline-segment other" style="width: 100%;"' +
                            ' onmouseenter="showTooltip(event, \'No activity logged today\')"' +
                            ' onmouseleave="hideTooltip()"' +
                            '></div>';
                    }
                    timelineBar += '</div>';
