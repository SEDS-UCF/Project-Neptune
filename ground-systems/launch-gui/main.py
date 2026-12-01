# This Python file uses the following encoding: utf-8
import sys
from pathlib import Path

from PySide6.QtGui import QGuiApplication
from PySide6.QtQml import QQmlApplicationEngine

from neptune_gui.backend import Backend

if __name__ == "__main__":
    app = QGuiApplication(sys.argv)
    engine = QQmlApplicationEngine()

    #The backend class goes here
    Backend_object = Backend()
    engine.rootContext().setContextProperty("Backend_object", Backend_object)

    engine.addImportPath(Path(__file__).parent)
    engine.loadFromModule("neptune_gui", "Main")
    if not engine.rootObjects():
        sys.exit(-1)
    sys.exit(app.exec())
