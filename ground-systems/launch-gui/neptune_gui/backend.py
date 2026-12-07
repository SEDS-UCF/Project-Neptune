from PySide6.QtCore import Slot, QObject, Signal, Property

class Backend(QObject):

    # this will let the QML know that the status has changed
    readyChanged = Signal()

    def __init__(self):

        # properly goes to the __init__ 
        super().__init__()
        
        # creates an attribute instance with the setting "False"
        self._ready = False


    # exposes the status of readiness as a boolean element
    @Property(bool, notify = readyChanged)
    def ready(self):
            return self._ready
    

    @Slot(str)
    def receive_status(self, bits):

        
        required_bits = "1111" # 1111 is the code that signals it is ready

        ready = (bits == required_bits)

        if ready != self._ready:
            self._ready = ready
            self.readyChanged.emit()

                
    @Slot()
    def say_launch(self):
        if not self._ready: # checks to see if it is false / not ready
            print("cannot launch.")
            return
        
        print("launch.") 
    