const emptied = [];
export function remembered(empty) {__u[425]=1;
    emptied.push(empty);
}
export function forgetCards() {__u[426]=1;
    for (const empty of emptied)empty();
}
