import Chat from './pages/Chat';
import Doctors from './pages/Doctors';
import Face from './pages/Face';
import History from './pages/History';
import Home from './pages/Home';
import Voice from './pages/Voice';
import Settings from './pages/Settings';
import Analysis from './pages/Analysis';
import Text from './pages/Text';
import LiveCall from './pages/LiveCall';
import __Layout from './Layout.jsx';


export const PAGES = {
    "Chat": Chat,
    "Call": LiveCall,
    "LiveCall": LiveCall,
    "call": LiveCall,
    "livecall": LiveCall,
    "live-call": LiveCall,
    "Doctors": Doctors,
    "Face": Face,
    "History": History,
    "Home": Home,
    "Voice": Voice,
    "Settings": Settings,
    "Analysis": Analysis,
    "Text": Text,
}

export const pagesConfig = {
    mainPage: "Home",
    Pages: PAGES,
    Layout: __Layout,
};