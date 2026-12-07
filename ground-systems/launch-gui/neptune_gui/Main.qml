import QtQuick
import QtQuick.Controls

Window {
    width: 640
    height: 480
    visible: true
    color: "gray"

    Button {
        id: bigredbutton
        text: "Launch"
        display: AbstractButton.TextOnly
        anchors.centerIn: parent
        onClicked: Backend_object.say_launch()
        enabled: Backend_object.ready
    }

    Switch {
        id: thrustersready
        x: 233
        y: 161
        text: "Is everything set?"
        // Prevents user from directly toggling switch
        enabled: false
        checked: Backend_object.ready
    }
}