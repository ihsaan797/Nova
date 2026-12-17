import React, { useState, useRef, useEffect, useMemo } from 'react';
import { GuestRequest, GuestFollowUp, RequestStatus, RequestPriority, User as AppUser } from '../types';
import { Search, Plus, Clock, CheckCircle2, AlertTriangle, User, BedDouble, Wrench, Utensils, Car, Sparkles, X, Calendar, FileDown, MessageSquare, RotateCcw, Droplets, Coffee, Scissors, Info, Shield, UserCheck, Check } from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { drawPdfHeader, getCachedPdfLogo, preparePdfLogo } from '../services/pdfLogo';

interface GuestRequestsProps {
  requests: GuestRequest[];
  followUps?: GuestFollowUp[];
  onRequestAdd: (request: Omit<GuestRequest, 'id' | 'createdAt' | 'updatedAt' | 'loggedBy'>) => void;
  onRequestUpdate: (id: string, updates: Partial<GuestRequest>) => void;
  logoUrl?: string;
  currentUser: AppUser;
  canManageRequests?: boolean;
  canExportData?: boolean;
}

const CATEGORIES = [
  'Housekeeping', 
  'Engineering', 
  'Aquaholics', 
  'F&B Service', 
  'F&B Production', 
  'Eskape Spa', 
  'Front Office', 
  'Security',
  'Others'
];

// Helper to get local date string in YYYY-MM-DD format
const getLocalToday = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

// Helper to format date to dd-mmm-yyyy
const formatToResortDate = (dateInput: Date | string) => {
  if (!dateInput) return '';
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (isNaN(date.getTime())) return dateInput.toString();

  const day = String(date.getDate()).padStart(2, '0');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = months[date.getMonth()];
  const year = date.getFullYear();
  
  return `${day}-${month}-${year}`;
};

export const GuestRequests: React.FC<GuestRequestsProps> = ({ 
  requests, 
  followUps = [],
  onRequestAdd, 
  onRequestUpdate, 
  logoUrl, 
  currentUser,
  canManageRequests = true,
  canExportData = true
}) => {
  const [filterStatus, setFilterStatus] = useState<RequestStatus | 'All'>('All');
  const [selectedDate, setSelectedDate] = useState<string>(getLocalToday());
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const dateInputRef = useRef<HTMLInputElement>(null);
  
  // Status Update Interaction State
  const [updatingRequest, setUpdatingRequest] = useState<{ id: string, nextStatus: RequestStatus } | null>(null);
  const [statusRemarks, setStatusRemarks] = useState('');

  // Form State
  const [newRoom, setNewRoom] = useState('');
  const [newGuest, setNewGuest] = useState('');
  const [newCategory, setNewCategory] = useState(CATEGORIES[0]);
  const [newPriority, setNewPriority] = useState<RequestPriority>('Medium');
  const [newDesc, setNewDesc] = useState('');

  // Follow Up Tracker Pre-fill Picker State
  const [showFollowUpPicker, setShowFollowUpPicker] = useState(false);
  const [followUpSearch, setFollowUpSearch] = useState('');
  const [selectedFollowUpId, setSelectedFollowUpId] = useState<string | null>(null);
  const [guestAutoFilled, setGuestAutoFilled] = useState(false);

  const followUpOptions = useMemo(() => {
    const today = getLocalToday();
    const getStayStatus = (fu: GuestFollowUp): 'In-House' | 'Expected' | 'Checked-Out' => {
      const arr = fu.arrivalDate?.split('T')[0] || '';
      const dep = fu.departureDate?.split('T')[0] || '';
      if (arr && dep) {
        if (today >= arr && today <= dep) return 'In-House';
        if (today < arr) return 'Expected';
        return 'Checked-Out';
      }
      return 'In-House';
    };

    const statusWeight = { 'In-House': 0, 'Expected': 1, 'Checked-Out': 2 };

    return followUps
      .filter((fu) => fu.guestName?.trim() && fu.roomNumber?.trim())
      .map((fu) => ({
        ...fu,
        effectiveRoom: fu.roomMove?.trim() ? fu.roomMove.trim() : fu.roomNumber.trim(),
        stayStatus: getStayStatus(fu),
      }))
      .sort((a, b) => {
        const diff = statusWeight[a.stayStatus] - statusWeight[b.stayStatus];
        if (diff !== 0) return diff;
        return (b.arrivalDate || '').localeCompare(a.arrivalDate || '');
      });
  }, [followUps]);

  const filteredFollowUpOptions = useMemo(() => {
    const q = followUpSearch.trim().toLowerCase();
    if (!q) return followUpOptions;
    return followUpOptions.filter((fu) => {
      const text = `${fu.roomNumber} ${fu.roomMove || ''} ${fu.effectiveRoom} ${fu.guestName} ${fu.stayStatus}`.toLowerCase();
      return text.includes(q);
    });
  }, [followUpOptions, followUpSearch]);

  const findRoomMatch = (roomInput: string) => {
    const roomQuery = roomInput.trim().toLowerCase();
    if (!roomQuery) return null;
    return (
      followUpOptions.find(
        (fu) =>
          fu.stayStatus === 'In-House' &&
          (fu.effectiveRoom.toLowerCase() === roomQuery || fu.roomNumber.trim().toLowerCase() === roomQuery)
      ) ||
      followUpOptions.find(
        (fu) =>
          fu.effectiveRoom.toLowerCase() === roomQuery || fu.roomNumber.trim().toLowerCase() === roomQuery
      ) ||
      null
    );
  };

  const matchingRoomSuggestion = useMemo(() => {
    if (selectedFollowUpId) return null;
    return findRoomMatch(newRoom);
  }, [newRoom, followUpOptions, selectedFollowUpId]);

  const handleSelectFollowUpGuest = (fu: (typeof followUpOptions)[number]) => {
    setNewRoom(fu.effectiveRoom);
    setNewGuest(fu.guestName.trim());
    setSelectedFollowUpId(fu.id);
    setGuestAutoFilled(true);
    setShowFollowUpPicker(false);
    setFollowUpSearch('');
  };

  const handleRoomInputChange = (val: string) => {
    setNewRoom(val);
    const match = findRoomMatch(val);
    if (!newGuest.trim() || guestAutoFilled) {
      if (match) {
        setNewGuest(match.guestName.trim());
        setSelectedFollowUpId(match.id);
        setGuestAutoFilled(true);
      } else {
        if (guestAutoFilled) setNewGuest('');
        setSelectedFollowUpId(null);
        setGuestAutoFilled(false);
      }
    } else if (selectedFollowUpId) {
      setSelectedFollowUpId(null);
    }
  };

  const resetNewRequestModal = () => {
    setNewRoom('');
    setNewGuest('');
    setNewDesc('');
    setNewPriority('Medium');
    setSelectedFollowUpId(null);
    setGuestAutoFilled(false);
    setFollowUpSearch('');
    setShowFollowUpPicker(false);
  };

  useEffect(() => {
    if (logoUrl) {
      preparePdfLogo(logoUrl);
    }
  }, [logoUrl]);

  // Filtering
  const filteredRequests = requests.filter(req => {
      // Ensure we have a date part to compare
      const reqDate = req.createdAt ? req.createdAt.split('T')[0] : '';
      const matchesDate = !selectedDate || reqDate === selectedDate;
      const matchesStatus = filterStatus === 'All' ? true : req.status === filterStatus;
      const matchesSearch = 
        req.roomNumber.toLowerCase().includes(searchTerm.toLowerCase()) || 
        req.guestName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        req.description.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (req.loggedBy && req.loggedBy.toLowerCase().includes(searchTerm.toLowerCase()));
      
      return matchesDate && matchesStatus && matchesSearch;
  });

  // Stats (based on filtered view)
  const pendingCount = filteredRequests.filter(r => r.status === 'Pending').length;
  const completedCount = filteredRequests.filter(r => r.status === 'Completed').length;
  const highPriorityCount = filteredRequests.filter(r => r.priority === 'High' && r.status !== 'Completed').length;

  const getCategoryIcon = (cat: string) => {
      switch(cat) {
          case 'Housekeeping': return <BedDouble size={16} />;
          case 'Engineering': return <Wrench size={16} />;
          case 'Aquaholics': return <Droplets size={16} />;
          case 'F&B Service': return <Utensils size={16} />;
          case 'F&B Production': return <Coffee size={16} />;
          case 'Eskape Spa': return <Scissors size={16} />;
          case 'Front Office': return <User size={16} />;
          case 'Security': return <Shield size={16} />;
          default: return <Info size={16} />;
      }
  };

  const getPriorityColor = (p: RequestPriority) => {
      switch(p) {
          case 'High': return 'bg-red-50 text-red-600 border-red-100';
          case 'Medium': return 'bg-orange-50 text-orange-600 border-orange-100';
          case 'Low': return 'bg-green-50 text-green-600 border-green-100';
      }
  };

  const getStatusColor = (s: RequestStatus) => {
      switch(s) {
          case 'Completed': return 'bg-green-100 text-green-700';
          default: return 'bg-yellow-100 text-yellow-700';
      }
  };

  const handleSubmit = (e: React.FormEvent) => {
      e.preventDefault();
      if (!newRoom || !newGuest || !newDesc) return;

      onRequestAdd({
          roomNumber: newRoom,
          guestName: newGuest,
          category: newCategory,
          priority: newPriority,
          description: newDesc,
          status: 'Pending'
      });

      // Reset & Close
      resetNewRequestModal();
      setIsModalOpen(false);
  };

  const handleConfirmStatusUpdate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!updatingRequest) return;

    onRequestUpdate(updatingRequest.id, { 
      status: updatingRequest.nextStatus,
      remarks: statusRemarks,
      updatedBy: currentUser.name
    });

    setUpdatingRequest(null);
    setStatusRemarks('');
  };

  const handleExportPDF = async () => {
    const doc = new jsPDF('l', 'mm', 'a4');
    const logo = getCachedPdfLogo(logoUrl) ?? (await preparePdfLogo(logoUrl));

    drawPdfHeader(doc, {
      brandTitle: 'NOVA MALDIVES',
      reportTitle: 'HUB TRAFFIC SHEET',
      logo: logo ?? null,
    });
    
    doc.setFontSize(10);
    doc.setTextColor(100);
    doc.setFont('helvetica', 'normal');
    
    // Use the dd-mmm-yyyy formatter here
    const formattedReportDate = selectedDate ? formatToResortDate(selectedDate) : 'All Dates';
    const currentTime = new Date();
    const formattedTime = currentTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
    const formattedGenDate = `${formatToResortDate(currentTime)}, ${formattedTime}`;

    doc.text(`Date: ${formattedReportDate}`, 14, 33);
    doc.text(`Generated: ${formattedGenDate}`, 14, 38);

    // Summary Box
    doc.setDrawColor(200);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(14, 43, 269, 14, 2, 2, 'FD');
    doc.setFontSize(10);
    doc.setTextColor(50);
    doc.text(`Total: ${filteredRequests.length} | Pending: ${pendingCount} | Completed: ${completedCount}`, 18, 52);

    // Table
    const tableBody = filteredRequests.map(req => [
      req.roomNumber,
      req.guestName,
      req.category,
      req.status,
      req.description,
      req.loggedBy,
      new Date(req.createdAt).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit', hour12: true}),
      req.remarks || '-',
      req.updatedBy || '-',
      req.updatedAt ? new Date(req.updatedAt).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit', hour12: true}) : '-'
    ]);

    autoTable(doc, {
      startY: 64,
      head: [['Room', 'Guest', 'Category', 'Status', 'Description', 'Logged By', 'Log Time', 'Remarks', 'Updated By', 'Update Time']],
      body: tableBody,
      headStyles: { 
          fillColor: [0, 139, 139],
          fontSize: 8,
          fontStyle: 'bold'
      },
      alternateRowStyles: { fillColor: [240, 248, 248] },
      styles: { fontSize: 7, cellPadding: 2 },
      columnStyles: { 
        4: { cellWidth: 40 },
        7: { cellWidth: 40 }
      }
    });

    window.open(doc.output('bloburl'), '_blank');
  };

  const sortedRequests = [...filteredRequests].sort((a, b) => {
      const priorityOrder = { High: 3, Medium: 2, Low: 1 };
      if (priorityOrder[a.priority] !== priorityOrder[b.priority]) {
          return priorityOrder[b.priority] - priorityOrder[a.priority];
      }
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  return (
    <div className="space-y-6 animate-fade-in max-w-6xl mx-auto md:h-[calc(100vh-140px)] h-auto flex flex-col">
      
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-gray-800 flex items-center gap-2">
            <Clock className="text-nova-teal" /> Guest Requests
          </h2>
          <p className="text-gray-500">Track and manage guest requests for the selected day.</p>
        </div>
        {canManageRequests && (
          <button 
              onClick={() => {
                resetNewRequestModal();
                setIsModalOpen(true);
              }}
              className="w-full md:w-auto bg-nova-teal text-white px-4 py-2 rounded-lg font-bold shadow-lg hover:bg-teal-700 transition-all flex items-center justify-center gap-2"
          >
              <Plus size={20} /> New Request
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="bg-white p-5 rounded-xl border border-gray-100 shadow-sm flex items-center justify-between">
              <div>
                  <p className="text-sm text-gray-500 font-medium mb-1">Pending Actions</p>
                  <h3 className="text-2xl font-bold text-gray-800">{pendingCount}</h3>
              </div>
              <div className="w-10 h-10 rounded-full bg-yellow-50 flex items-center justify-center text-yellow-600">
                  <Clock size={20} />
              </div>
          </div>
          <div className="bg-white p-5 rounded-xl border border-gray-100 shadow-sm flex items-center justify-between">
              <div>
                  <p className="text-sm text-gray-500 font-medium mb-1">Completed</p>
                  <h3 className="text-2xl font-bold text-gray-800">{completedCount}</h3>
              </div>
              <div className="w-10 h-10 rounded-full bg-green-50 flex items-center justify-center text-green-600">
                  <CheckCircle2 size={20} />
              </div>
          </div>
          <div className="bg-white p-5 rounded-xl border border-gray-100 shadow-sm flex items-center justify-between">
              <div>
                  <p className="text-sm text-gray-500 font-medium mb-1">High Priority</p>
                  <h3 className="text-2xl font-bold text-red-600">{highPriorityCount}</h3>
              </div>
              <div className="w-10 h-10 rounded-full bg-red-50 flex items-center justify-center text-red-600 animate-pulse">
                  <AlertTriangle size={20} />
              </div>
          </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 flex flex-col md:flex-1 md:overflow-hidden h-auto">
          <div className="p-4 border-b border-gray-100 flex flex-col gap-4 bg-gray-50">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
                       <div 
                        className="flex items-center bg-white border border-gray-200 rounded-lg px-3 py-2 shadow-sm w-full md:w-auto cursor-pointer hover:border-nova-teal group transition-colors"
                        onClick={() => dateInputRef.current?.showPicker()}
                       >
                           <Calendar size={16} className="text-gray-400 mr-2 flex-shrink-0 group-hover:text-nova-teal" />
                           <input 
                              ref={dateInputRef}
                              type="date" 
                              className="text-sm outline-none text-gray-900 bg-transparent w-full cursor-pointer font-medium"
                              value={selectedDate}
                              onChange={(e) => setSelectedDate(e.target.value)}
                           />
                           {selectedDate && (
                             <button 
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedDate('');
                                }}
                                className="ml-2 text-gray-400 hover:text-red-500 transition-colors p-1"
                                title="Clear date filter"
                             >
                               <RotateCcw size={14} />
                             </button>
                           )}
                       </div>
                       {canExportData && (
                         <button 
                            onClick={handleExportPDF}
                            disabled={filteredRequests.length === 0}
                            className="flex items-center justify-center gap-2 px-3 py-2 bg-white border border-gray-200 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-50 hover:text-nova-teal hover:border-nova-teal transition-all disabled:opacity-50 disabled:cursor-not-allowed w-full md:w-auto shadow-sm"
                            title="Generate Hub Traffic Sheet PDF"
                         >
                             <FileDown size={18} /> Export Report
                         </button>
                       )}
                  </div>
                  
                  <div className="relative w-full md:w-64">
                       <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                       <input 
                         type="text" 
                         placeholder="Search room, guest..." 
                         className="pl-9 pr-4 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-nova-teal w-full text-gray-900 bg-white shadow-sm"
                         value={searchTerm}
                         onChange={(e) => setSearchTerm(e.target.value)}
                       />
                  </div>
              </div>

              <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
                  {(['All', 'Pending', 'Completed'] as const).map(status => (
                      <button
                        key={status}
                        onClick={() => setFilterStatus(status)}
                        className={`px-4 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-colors border ${
                            filterStatus === status 
                            ? 'bg-nova-teal text-white border-nova-teal shadow-sm' 
                            : 'bg-white text-gray-500 border-gray-200 hover:border-gray-300 shadow-sm'
                        }`}
                      >
                          {status}
                      </button>
                  ))}
              </div>
          </div>

          <div className="md:flex-1 md:overflow-y-auto p-4 space-y-3">
              {sortedRequests.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-48 md:h-full text-gray-400">
                      <Clock size={48} className="mb-2 opacity-20" />
                      <p>No requests found matching your criteria.</p>
                      <p className="text-xs text-gray-400 mt-1">Try changing the date or filters.</p>
                  </div>
              ) : (
                  sortedRequests.map(req => (
                      <div key={req.id} className="bg-white border border-gray-100 rounded-xl shadow-sm hover:shadow-md transition-shadow relative overflow-hidden">
                          <div className={`absolute top-0 left-0 right-0 h-1.5 md:h-full md:w-1.5 md:right-auto md:bottom-0 ${req.priority === 'High' ? 'bg-red-500' : req.priority === 'Medium' ? 'bg-orange-400' : 'bg-green-400'}`}></div>
                          
                          <div className="p-4 pt-5 md:pt-4 md:pl-6 flex flex-col md:flex-row gap-4 items-start md:items-center">
                            <div className="flex-1 min-w-0 w-full">
                                <div className="flex items-center gap-3 mb-1 flex-wrap">
                                    <span className="font-bold text-lg text-gray-800">Rm {req.roomNumber}</span>
                                    <span className="text-gray-400 text-sm flex items-center gap-1">
                                        <User size={12} /> {req.guestName}
                                    </span>
                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide border ${getPriorityColor(req.priority)}`}>
                                        {req.priority}
                                    </span>
                                </div>
                                <div className="flex flex-col md:flex-row md:items-center gap-1 md:gap-2 text-sm text-gray-600 mb-1">
                                    <span className="flex items-center gap-1 font-medium text-gray-500 bg-gray-50 px-2 py-0.5 rounded w-fit">
                                        {getCategoryIcon(req.category)} {req.category}
                                    </span>
                                    <span className="hidden md:inline text-gray-300">•</span>
                                    <span className="break-words font-medium">{req.description}</span>
                                </div>
                                
                                {req.remarks && (
                                    <div className="text-xs text-teal-600 italic bg-teal-50/50 px-2 py-1 rounded border border-teal-100 flex items-start gap-1.5 mb-1 max-w-xl">
                                        <MessageSquare size={12} className="mt-0.5 flex-shrink-0" />
                                        <span>Remarks: {req.remarks}</span>
                                    </div>
                                )}

                                <div className="flex items-center gap-3 text-[10px] md:text-xs text-gray-400 mt-1 flex-wrap">
                                    <span>Logged: {new Date(req.createdAt).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit', hour12: true})} by <span className="text-gray-600 font-medium">{req.loggedBy}</span></span>
                                    {req.updatedBy && (
                                        <span className="text-teal-600 font-medium">Updated: {new Date(req.updatedAt).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit', hour12: true})} by {req.updatedBy}</span>
                                    )}
                                </div>
                            </div>

                            <div className="flex items-center gap-3 self-end md:self-center w-full md:w-auto justify-between md:justify-end border-t md:border-t-0 border-gray-50 pt-3 md:pt-0 mt-2 md:mt-0">
                                <span className={`px-3 py-1 rounded-full text-xs font-bold ${getStatusColor(req.status)}`}>
                                    {req.status}
                                </span>
                                
                                {canManageRequests && (
                                  <div className="flex items-center bg-gray-50 rounded-lg p-1 border border-gray-100">
                                      {req.status === 'Completed' ? (
                                          <button 
                                              onClick={() => setUpdatingRequest({ id: req.id, nextStatus: 'Pending' })}
                                              className="p-2 text-amber-600 hover:bg-amber-50 rounded-md transition-colors" 
                                              title="Reopen as Pending"
                                          >
                                              <RotateCcw size={18} />
                                          </button>
                                      ) : (
                                          <button 
                                              onClick={() => setUpdatingRequest({ id: req.id, nextStatus: 'Completed' })}
                                              className="p-2 text-green-600 hover:bg-green-50 rounded-md transition-colors" 
                                              title="Complete"
                                          >
                                              <CheckCircle2 size={18} />
                                          </button>
                                      )}
                                  </div>
                                )}
                            </div>
                          </div>
                      </div>
                  ))
              )}
          </div>
      </div>

      {/* Status Update Remarks Modal */}
      {updatingRequest && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in">
              <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-slide-down">
                  <div className="p-5 border-b border-gray-100 flex justify-between items-center bg-gray-50">
                      <h3 className="text-lg font-bold text-gray-800">Change Status: {updatingRequest.nextStatus}</h3>
                      <button onClick={() => setUpdatingRequest(null)} className="text-gray-400 hover:text-gray-600">
                          <X size={20} />
                      </button>
                  </div>
                  <form onSubmit={handleConfirmStatusUpdate} className="p-6 space-y-4">
                      <p className="text-sm text-gray-500">Adding remarks is recommended for status changes.</p>
                      <div>
                          <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Remarks / Action Taken</label>
                          <textarea 
                              autoFocus
                              rows={3}
                              placeholder="e.g. Assigned to Housekeeping attendant Ahmed..."
                              className="w-full p-3 border border-gray-200 rounded-xl focus:outline-none focus:border-nova-teal resize-none text-sm text-gray-900 bg-white"
                              value={statusRemarks}
                              onChange={(e) => setStatusRemarks(e.target.value)}
                          />
                      </div>
                      <div className="flex gap-3">
                          <button 
                              type="button" 
                              onClick={() => setUpdatingRequest(null)}
                              className="flex-1 py-2.5 text-gray-500 hover:bg-gray-100 rounded-xl font-medium"
                          >
                              Cancel
                          </button>
                          <button 
                              type="submit" 
                              className="flex-1 py-2.5 bg-nova-teal text-white rounded-xl font-bold shadow-lg hover:bg-teal-700 transition-all"
                          >
                              Update Status
                          </button>
                      </div>
                  </form>
              </div>
          </div>
      )}

      {/* Add Modal */}
      {isModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 animate-fade-in overflow-y-auto">
              <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg overflow-hidden animate-slide-down my-auto">
                  <div className="p-6 border-b border-gray-100 flex justify-between items-center bg-gray-50">
                      <h3 className="text-lg font-bold text-gray-800">Log New Guest Request</h3>
                      <button
                        onClick={() => {
                          resetNewRequestModal();
                          setIsModalOpen(false);
                        }}
                        className="text-gray-400 hover:text-gray-600"
                      >
                          <X size={20} />
                      </button>
                  </div>
                  <form onSubmit={handleSubmit} className="p-6 space-y-4">
                      {/* Follow Up Tracker Pre-fill Picker */}
                      {followUpOptions.length > 0 && (
                        <div className="bg-teal-50/70 border border-teal-200/80 rounded-xl p-3 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs font-bold text-teal-800">
                              <UserCheck size={15} className="text-nova-teal shrink-0" />
                              <span>Pre-fill from Follow Up Tracker</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => setShowFollowUpPicker((prev) => !prev)}
                              className="px-2.5 py-1 rounded-lg bg-white border border-teal-200 text-nova-teal text-xs font-bold hover:bg-teal-50 transition-colors"
                            >
                              {showFollowUpPicker ? 'Hide List' : 'Select Guest'}
                            </button>
                          </div>

                          {selectedFollowUpId && (
                            <div className="flex items-center justify-between gap-2 bg-white px-3 py-1.5 rounded-lg border border-teal-200 text-xs">
                              <span className="text-teal-700 font-semibold flex items-center gap-1.5">
                                <Check size={13} className="text-emerald-600" />
                                Pre-filled: Rm {newRoom} — {newGuest}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedFollowUpId(null);
                                  setGuestAutoFilled(false);
                                  setNewRoom('');
                                  setNewGuest('');
                                }}
                                className="text-gray-400 hover:text-red-500 font-bold"
                              >
                                Clear
                              </button>
                            </div>
                          )}

                          {showFollowUpPicker && (
                            <div className="space-y-2 pt-1">
                              <div className="relative">
                                <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                                <input
                                  type="text"
                                  value={followUpSearch}
                                  onChange={(e) => setFollowUpSearch(e.target.value)}
                                  placeholder="Search follow-up guest by room or name..."
                                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-teal-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-nova-teal/40 text-gray-800"
                                />
                              </div>

                              <div className="max-h-44 overflow-y-auto divide-y divide-gray-100 bg-white rounded-lg border border-teal-100">
                                {filteredFollowUpOptions.length === 0 ? (
                                  <p className="p-3 text-center text-xs text-gray-400">
                                    No matching guests found in Follow Up Tracker.
                                  </p>
                                ) : (
                                  filteredFollowUpOptions.map((fu) => (
                                    <button
                                      key={fu.id}
                                      type="button"
                                      onClick={() => handleSelectFollowUpGuest(fu)}
                                      className="w-full text-left px-3 py-2 hover:bg-teal-50/70 transition-colors flex items-center justify-between gap-2"
                                    >
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <span className="text-xs font-bold text-gray-900">
                                            Rm {fu.roomMove?.trim() ? `${fu.roomNumber} → ${fu.roomMove.trim()}` : fu.roomNumber}
                                          </span>
                                          <span className="text-xs font-semibold text-gray-700 truncate">
                                            {fu.guestName}
                                          </span>
                                        </div>
                                        <p className="text-[10px] text-gray-400 mt-0.5">
                                          {formatToResortDate(fu.arrivalDate)} – {formatToResortDate(fu.departureDate)}
                                        </p>
                                      </div>
                                      <span
                                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                                          fu.stayStatus === 'In-House'
                                            ? 'bg-emerald-100 text-emerald-700'
                                            : fu.stayStatus === 'Expected'
                                            ? 'bg-blue-100 text-blue-700'
                                            : 'bg-gray-100 text-gray-500'
                                        }`}
                                      >
                                        {fu.stayStatus}
                                      </span>
                                    </button>
                                  ))
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div>
                              <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Room Number</label>
                              <input 
                                  type="text" 
                                  required
                                  placeholder="e.g. 101"
                                  className="w-full p-2 border border-gray-200 rounded-lg focus:outline-none focus:border-nova-teal text-gray-900 bg-white"
                                  value={newRoom}
                                  onChange={(e) => handleRoomInputChange(e.target.value)}
                              />
                              {matchingRoomSuggestion && newGuest.trim().toLowerCase() !== matchingRoomSuggestion.guestName.trim().toLowerCase() && (
                                <button
                                  type="button"
                                  onClick={() => handleSelectFollowUpGuest(matchingRoomSuggestion)}
                                  className="mt-1.5 text-[11px] font-bold text-nova-teal hover:text-teal-700 flex items-center gap-1 text-left"
                                >
                                  <UserCheck size={12} className="shrink-0" />
                                  <span>Use: {matchingRoomSuggestion.guestName} ({matchingRoomSuggestion.stayStatus})</span>
                                </button>
                              )}
                          </div>
                          <div>
                              <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Guest Name</label>
                              <input 
                                  type="text" 
                                  required
                                  placeholder="e.g. Mr. Smith"
                                  className="w-full p-2 border border-gray-200 rounded-lg focus:outline-none focus:border-nova-teal text-gray-900 bg-white"
                                  value={newGuest}
                                  onChange={(e) => {
                                    setNewGuest(e.target.value);
                                    setGuestAutoFilled(false);
                                  }}
                              />
                          </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div>
                              <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Category</label>
                              <select 
                                  className="w-full p-2 border border-gray-200 rounded-lg focus:outline-none focus:border-nova-teal bg-white text-gray-900"
                                  value={newCategory}
                                  onChange={(e) => setNewCategory(e.target.value)}
                              >
                                  {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                              </select>
                          </div>
                          <div>
                              <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Priority</label>
                              <select 
                                  className="w-full p-2 border border-gray-200 rounded-lg focus:outline-none focus:border-nova-teal bg-white text-gray-900"
                                  value={newPriority}
                                  onChange={(e) => setNewPriority(e.target.value as RequestPriority)}
                              >
                                  <option value="Low">Low</option>
                                  <option value="Medium">Medium</option>
                                  <option value="High">High</option>
                              </select>
                          </div>
                      </div>

                      <div>
                          <label className="block text-xs font-bold text-gray-500 uppercase mb-1">Description</label>
                          <textarea 
                              required
                              rows={3}
                              placeholder="Describe the request details..."
                              className="w-full p-2 border border-gray-200 rounded-lg focus:outline-none focus:border-nova-teal resize-none text-gray-900 bg-white"
                              value={newDesc}
                              onChange={(e) => setNewDesc(e.target.value)}
                          />
                      </div>

                      <div className="pt-2 flex justify-end gap-3">
                          <button 
                              type="button" 
                              onClick={() => {
                                resetNewRequestModal();
                                setIsModalOpen(false);
                              }}
                              className="px-4 py-2 text-gray-500 hover:bg-gray-100 rounded-lg text-sm font-medium"
                          >
                              Cancel
                          </button>
                          <button 
                              type="submit" 
                              className="px-6 py-2 bg-nova-teal text-white rounded-lg text-sm font-bold shadow-lg hover:bg-teal-700 transition-all"
                          >
                              Log Request
                          </button>
                      </div>
                  </form>
              </div>
          </div>
      )}
    </div>
  );
};