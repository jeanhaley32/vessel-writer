// The pieces of a software system. Colours group them: people 3, programs 1, data 5, outside 2.
#kit(
  name: "Architecture",
  pieces: (
    (id: "person", name: "Person", shape: "circle", colour: 3, group: "People", meaning: "A person"),
    (id: "app", name: "App", shape: "pill", colour: 1, group: "Programs", meaning: "An app people use"),
    (id: "service", name: "Service", shape: "rect", colour: 1, group: "Programs", meaning: "A service"),
    (id: "worker", name: "Worker", shape: "hex", colour: 1, group: "Programs", meaning: "A background worker"),
    (id: "db", name: "Database", shape: "db", colour: 5, group: "Data", meaning: "Stores data"),
    (id: "queue", name: "Queue", shape: "chevron", colour: 5, group: "Data", meaning: "A queue of messages"),
    (id: "cache", name: "Cache", shape: "ellipse", colour: 5, group: "Data", meaning: "A cache"),
    (id: "gateway", name: "Gateway", shape: "diamond", colour: 1, group: "Programs", meaning: "A gateway or router"),
    (id: "outside", name: "Outside system", shape: "house", colour: 2, group: "Outside", meaning: "A system we do not run"),
  ),
  arrows: (
    (id: "request", name: "Request", line: "solid", meaning: "Request"),
    (id: "message", name: "Message or event", line: "dashed", meaning: "Message or event"),
  ),
  areas: (
    (id: "host", name: "Machine or host", meaning: "A machine or host"),
    (id: "network", name: "Network", line: "dotted", colour: 4, meaning: "A network"),
    (id: "external", name: "Outside our control", line: "dashed", colour: 2, meaning: "Outside our control"),
  ),
)
