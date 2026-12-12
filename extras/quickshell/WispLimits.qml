// An untested example: wisp's test suite cannot run Quickshell. Adapt it before relying on it.
//
// Runs `wisp limits --json` every 60 s and draws one bar per profile per window. Put it inside
// a PanelWindow or any other Quickshell item. `wisp` must be on the PATH.
import QtQuick
import QtQuick.Layouts
import Quickshell.Io

ColumnLayout {
    id: root
    property var profiles: []
    spacing: 4

    Process {
        id: ask
        command: ["wisp", "limits", "--json"]
        stdout: StdioCollector {
            onStreamFinished: {
                try {
                    root.profiles = JSON.parse(text).profiles
                } catch (e) {
                    root.profiles = []
                }
            }
        }
    }

    Timer {
        interval: 60000
        running: true
        repeat: true
        triggeredOnStart: true
        onTriggered: ask.running = true
    }

    Repeater {
        model: root.profiles
        delegate: ColumnLayout {
            required property var modelData
            Text { text: modelData.label; color: "#cccccc" }
            Repeater {
                model: modelData.windows
                delegate: RowLayout {
                    required property var modelData
                    Text { text: modelData.name; color: "#999999"; Layout.preferredWidth: 110 }
                    Rectangle {
                        Layout.preferredWidth: 120
                        height: 6
                        color: "#333333"
                        Rectangle {
                            width: parent.width * Math.min(modelData.used, 100) / 100
                            height: parent.height
                            color: modelData.used >= 90 ? "#e06c75" : "#98c379"
                        }
                    }
                    Text { text: Math.round(modelData.used) + "%"; color: "#cccccc" }
                }
            }
        }
    }
}
