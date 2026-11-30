/* =========================================
   CAMPUS LOST & FOUND - ADMIN DASHBOARD
========================================= */

const API_URL = "http://localhost:3000";
const token = localStorage.getItem("token");

let currentApprovalType = "lost";
let currentReportType = "lost";
let userChart = null;
let allUsers = [];
let currentUser = null;
let adminProfile = null;


// =========================================
// AUTHENTICATION
// =========================================

try {
    currentUser = JSON.parse(localStorage.getItem("user"));
} catch (error) {
    currentUser = null;
}

if (!token || !currentUser || currentUser.role !== "admin") {
    alert("Access denied. Administrator login required.");
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    window.location.href = "login.html";
}


// =========================================
// GENERAL HELPERS
// =========================================

// Supports Cloudinary URLs and legacy local images
function resolveImageUrl(imageUrl) {
    if (!imageUrl) return "";

    let url;

    if (/^https?:\/\//i.test(imageUrl)) {
        url = imageUrl;
    } else if (imageUrl.startsWith("/")) {
        url = API_URL + imageUrl;
    } else {
        url = API_URL + "/uploads/" + encodeURIComponent(imageUrl);
    }

    return url + (url.includes("?") ? "&" : "?") +
        "t=" + Date.now();
}


async function apiRequest(endpoint, options = {}) {
    const headers = {
        Authorization: "Bearer " + token,
        ...(options.headers || {})
    };

    // Let the browser set the multipart boundary for FormData.
    if (!(options.body instanceof FormData)) {
        headers["Content-Type"] = "application/json";
    }

    const response = await fetch(API_URL + endpoint, {
        ...options,
        headers
    });

    let data;

    try {
        data = await response.json();
    } catch (error) {
        data = {};
    }

    if (response.status === 401 || response.status === 403) {
        throw new Error(data.message || "Access denied or session expired.");
    }

    if (!response.ok) {
        throw new Error(data.message || "Request failed.");
    }

    return data;
}


function getArray(data) {
    if (Array.isArray(data)) return data;
    if (Array.isArray(data.items)) return data.items;
    if (Array.isArray(data.data)) return data.data;
    return [];
}


function setText(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = value ?? 0;
}


function formatDate(value) {
    if (!value) return "Not available";

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);

    return date.toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric"
    });
}


function formatDateTime(value) {
    if (!value) return "Not available";

    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);

    return date.toLocaleString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit"
    });
}


function createElement(tag, className, text) {
    const element = document.createElement(tag);

    if (className) element.className = className;

    if (text !== undefined && text !== null) {
        element.textContent = text;
    }

    return element;
}


function showMessage(container, message, className = "empty-message") {
    container.replaceChildren();
    container.appendChild(createElement("p", className, message));
}


function escapeStatus(status) {
    return String(status || "Unknown").toLowerCase();
}


function createStatusBadge(status) {
    const badge = createElement("span", "status-badge", status || "Unknown");
    const normalized = escapeStatus(status);

    if (normalized === "approved") {
        badge.classList.add("status-approved");
    } else if (normalized === "pending") {
        badge.classList.add("status-pending");
    } else if (normalized === "rejected") {
        badge.classList.add("status-rejected");
    }

    return badge;
}


function createActionButton(text, className, callback) {
    const button = createElement("button", "action-button " + className, text);
    button.type = "button";
    button.addEventListener("click", callback);
    return button;
}


// =========================================
// ADMIN PROFILE
// =========================================

function updateAdminAvatar(profile) {
    const name = profile?.name || currentUser?.name || "Administrator";
    const imageUrl = profile?.profile_image_url;

    const avatarElements = [
        document.getElementById("adminAvatar"),
        document.getElementById("adminSettingsAvatar")
    ].filter(Boolean);

    avatarElements.forEach(avatar => {
        avatar.replaceChildren();

        if (imageUrl) {
            const image = document.createElement("img");
            image.src = resolveImageUrl(imageUrl);
            image.alt = "Admin profile photo";
            image.style.width = "100%";
            image.style.height = "100%";
            image.style.objectFit = "cover";
            image.style.borderRadius = "50%";

            image.onerror = () => {
                avatar.textContent = name.charAt(0).toUpperCase();
            };

            avatar.appendChild(image);
        } else {
            avatar.textContent = name.charAt(0).toUpperCase();
        }
    });
}


function displayAdminProfile(profile) {
    adminProfile = profile;

    const name = profile.name || "Administrator";
    const email = profile.email || "";

    setText("adminName", name);
    setText("welcomeName", name);
    setText("settingsName", name);
    setText("settingsEmail", email);

    setText("profileDisplayName", name);
    setText("profileDisplayEmail", email);
    setText("settingsPhone", profile.phone || "Not provided");
    setText("settingsDepartment", profile.department || "Not provided");
    setText("settingsStudentId", profile.student_id || "Not provided");
    setText("settingsRole", profile.role || "admin");
    setText("settingsMemberSince", formatDate(profile.created_at));
    setText("settingsBio", profile.bio || "No bio added yet.");

    const editName = document.getElementById("adminEditName");
    const editPhone = document.getElementById("adminEditPhone");
    const editDepartment = document.getElementById("adminEditDepartment");
    const editStudentId = document.getElementById("adminEditStudentId");
    const editBio = document.getElementById("adminEditBio");

    if (editName) editName.value = profile.name || "";
    if (editPhone) editPhone.value = profile.phone || "";
    if (editDepartment) editDepartment.value = profile.department || "";
    if (editStudentId) editStudentId.value = profile.student_id || "";
    if (editBio) editBio.value = profile.bio || "";

    updateAdminAvatar(profile);
}


async function loadAdminProfile() {
    try {
        const profile = await apiRequest("/api/profile");
        displayAdminProfile(profile);
    } catch (error) {
        console.error("Admin profile loading error:", error);

        // Keep the dashboard usable if profile loading fails.
        const name = currentUser?.name || "Administrator";

        setText("adminName", name);
        setText("welcomeName", name);
        setText("settingsName", name);
        setText("settingsEmail", currentUser?.email || "");
        setText("profileDisplayName", name);
        setText("profileDisplayEmail", currentUser?.email || "");

        updateAdminAvatar(currentUser);
    }
}


// Show/hide profile editing form.
document.getElementById("adminShowEditProfile")
    ?.addEventListener("click", () => {
        document.getElementById("adminEditProfileForm")?.classList.remove("hidden");
    });

document.getElementById("adminCancelEditProfile")
    ?.addEventListener("click", () => {
        document.getElementById("adminEditProfileForm")?.classList.add("hidden");

        if (adminProfile) displayAdminProfile(adminProfile);
    });


// Save profile information.
document.getElementById("adminEditProfileForm")
    ?.addEventListener("submit", async event => {
        event.preventDefault();

        const message = document.getElementById("adminProfileMessage");

        const payload = {
            name: document.getElementById("adminEditName")?.value.trim() || "",
            phone: document.getElementById("adminEditPhone")?.value.trim() || "",
            department: document.getElementById("adminEditDepartment")?.value.trim() || "",
            student_id: document.getElementById("adminEditStudentId")?.value.trim() || "",
            bio: document.getElementById("adminEditBio")?.value.trim() || ""
        };

        if (!payload.name) {
            if (message) message.textContent = "Name is required.";
            return;
        }

        try {
            const result = await apiRequest("/api/profile", {
                method: "PUT",
                body: JSON.stringify(payload)
            });

            if (message) message.textContent = result.message || "Profile updated successfully.";

            // Keep the local login information synchronized.
            currentUser = {
                ...currentUser,
                name: payload.name
            };

            localStorage.setItem("user", JSON.stringify(currentUser));

            await loadAdminProfile();

            document.getElementById("adminEditProfileForm")
                ?.classList.add("hidden");

        } catch (error) {
            if (message) message.textContent = error.message;
        }
    });


// Open photo chooser.
document.getElementById("adminChoosePhoto")
    ?.addEventListener("click", () => {
        document.getElementById("adminPhotoInput")?.click();
    });


// Upload profile photo.
document.getElementById("adminPhotoInput")
    ?.addEventListener("change", async event => {
        const file = event.target.files?.[0];
        const message = document.getElementById("adminProfileMessage");

        if (!file) return;

        const allowedTypes = ["image/jpeg", "image/png", "image/webp"];

        if (!allowedTypes.includes(file.type)) {
            if (message) message.textContent = "Please select a JPG, PNG, or WEBP image.";
            event.target.value = "";
            return;
        }

        if (file.size > 5 * 1024 * 1024) {
            if (message) message.textContent = "Image size must be 5 MB or less.";
            event.target.value = "";
            return;
        }

        const formData = new FormData();
        formData.append("profileImage", file);

        try {
            const result = await apiRequest("/api/profile/photo", {
                method: "POST",
                body: formData
            });

            if (message) message.textContent = result.message || "Profile photo uploaded.";

            await loadAdminProfile();

        } catch (error) {
            if (message) message.textContent = error.message;
        }

        event.target.value = "";
    });


// Remove profile photo.
document.getElementById("adminRemovePhoto")
    ?.addEventListener("click", async () => {
        const message = document.getElementById("adminProfileMessage");

        if (!confirm("Are you sure you want to remove your profile photo?")) {
            return;
        }

        try {
            const result = await apiRequest("/api/profile/photo", {
                method: "DELETE"
            });

            if (message) message.textContent = result.message || "Profile photo removed.";

            await loadAdminProfile();

        } catch (error) {
            if (message) message.textContent = error.message;
        }
    });


// Show/hide password form.
document.getElementById("adminShowPasswordForm")
    ?.addEventListener("click", () => {
        document.getElementById("adminChangePasswordForm")
            ?.classList.remove("hidden");
    });

document.getElementById("adminCancelPassword")
    ?.addEventListener("click", () => {
        document.getElementById("adminChangePasswordForm")
            ?.classList.add("hidden");

        document.getElementById("adminChangePasswordForm")?.reset();

        const message = document.getElementById("adminPasswordMessage");
        if (message) message.textContent = "";
    });


// Change admin password.
document.getElementById("adminChangePasswordForm")
    ?.addEventListener("submit", async event => {
        event.preventDefault();

        const message = document.getElementById("adminPasswordMessage");

        const payload = {
            currentPassword: document.getElementById("adminCurrentPassword")?.value || "",
            newPassword: document.getElementById("adminNewPassword")?.value || "",
            confirmPassword: document.getElementById("adminConfirmPassword")?.value || ""
        };

        try {
            const result = await apiRequest("/api/profile/change-password", {
                method: "PUT",
                body: JSON.stringify(payload)
            });

            if (message) {
                message.textContent = result.message || "Password changed successfully.";
            }

            event.target.reset();

            document.getElementById("adminChangePasswordForm")
                ?.classList.add("hidden");

        } catch (error) {
            if (message) message.textContent = error.message;
        }
    });


// =========================================
// SIDEBAR NAVIGATION
// =========================================

const navigationButtons = document.querySelectorAll(".nav-item[data-section]");

navigationButtons.forEach(button => {
    button.addEventListener("click", function() {
        const sectionName = this.dataset.section;

        document.querySelectorAll(".nav-item[data-section]")
            .forEach(item => item.classList.remove("active"));

        this.classList.add("active");

        document.querySelectorAll(".dashboard-section")
            .forEach(section => section.classList.remove("active"));

        const selectedSection = document.getElementById(sectionName);

        if (selectedSection) selectedSection.classList.add("active");

        const titles = {
            overview: ["Dashboard Overview", "Welcome to your administration panel."],
            approvals: ["Pending Approvals", "Review submitted Lost and Found reports."],
            reports: ["Manage Reports", "View and manage all reported items."],
            users: ["User Management", "View registered platform users."],
            claims: ["Claims Management", "View submitted item claims."],
            analytics: ["Platform Analytics", "Monitor platform statistics."],
            settings: ["Admin Settings", "Manage administrator account information."]
        };

        const details = titles[sectionName] || titles.overview;

        setText("pageTitle", details[0]);
        setText("pageSubtitle", details[1]);

        if (sectionName === "overview") {
            loadDashboardStats();
            loadWeeklyChart();
            loadRecentActivity();
        }

        if (sectionName === "approvals") loadApprovals(currentApprovalType);
        if (sectionName === "reports") loadReports(currentReportType);
        if (sectionName === "users") loadUsers();
        if (sectionName === "claims") loadClaims();

        if (sectionName === "analytics") {
            loadDashboardStats();
            loadWeeklyChart();
        }

        if (sectionName === "settings") loadAdminProfile();
    });
});


// =========================================
// LOGOUT
// =========================================

function logout() {
    const confirmed = confirm("Are you sure you want to logout?");
    if (!confirmed) return;

    localStorage.removeItem("token");
    localStorage.removeItem("user");
    sessionStorage.removeItem("token");
    sessionStorage.removeItem("user");

    window.location.href = "login.html";
}

document.getElementById("logoutButton")?.addEventListener("click", logout);
document.getElementById("settingsLogout")?.addEventListener("click", logout);


// =========================================
// DASHBOARD STATISTICS
// =========================================

async function loadDashboardStats() {
    try {
        const stats = await apiRequest("/api/admin/dashboard-stats");

        setText("totalUsers", stats.total_users);
        setText("usersToday", stats.users_today);
        setText("totalLost", stats.total_lost_items);
        setText("totalFound", stats.total_found_items);
        setText("pendingLost", stats.pending_lost_items);
        setText("pendingFound", stats.pending_found_items);
        setText("usersThisWeek", stats.users_this_week);
        setText("usersLastWeek", stats.users_last_week);
        setText("approvedLost", stats.approved_lost_items);
        setText("approvedFound", stats.approved_found_items);
        setText("rejectedLost", stats.rejected_lost_items);
        setText("rejectedFound", stats.rejected_found_items);

        const pending =
            Number(stats.pending_lost_items || 0) +
            Number(stats.pending_found_items || 0);

        const approved =
            Number(stats.approved_lost_items || 0) +
            Number(stats.approved_found_items || 0);

        const rejected =
            Number(stats.rejected_lost_items || 0) +
            Number(stats.rejected_found_items || 0);

        setText("pendingReports", pending);
        setText("approvedReports", approved);
        setText("rejectedReports", rejected);
        setText("pendingCount", pending);

    } catch (error) {
        console.error("Dashboard statistics error:", error);
        alert("Unable to load dashboard statistics: " + error.message);
    }
}


// =========================================
// WEEKLY USER REGISTRATION CHART
// =========================================

async function loadWeeklyChart() {
    try {
        const result = await apiRequest("/api/admin/weekly-user-stats");
        const rows = getArray(result);

        const labels = rows.map(row =>
            formatDate(row.date || row.registration_date || row.day)
        );

        const values = rows.map(row =>
            Number(row.total_users ?? row.user_count ?? row.count ?? row.total ?? 0)
        );

        const canvas = document.getElementById("userChart");

        if (!canvas || typeof Chart === "undefined") return;

        if (userChart) userChart.destroy();

        userChart = new Chart(canvas, {
            type: "line",
            data: {
                labels,
                datasets: [{
                    label: "New Users",
                    data: values,
                    borderColor: "#2563eb",
                    backgroundColor: "rgba(37, 99, 235, 0.12)",
                    borderWidth: 3,
                    fill: true,
                    tension: 0.35,
                    pointRadius: 4,
                    pointBackgroundColor: "#2563eb"
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false }
                },
                scales: {
                    y: {
                        beginAtZero: true,
                        ticks: { precision: 0 }
                    }
                }
            }
        });

    } catch (error) {
        console.error("Weekly chart error:", error);
    }
}


// =========================================
// RECENT ACTIVITY
// =========================================

function createRecentActivitySection() {
    const overview = document.getElementById("overview");
    if (!overview) return null;

    let panel = document.getElementById("recentActivityPanel");
    if (panel) return panel;

    panel = createElement("div", "dashboard-panel");
    panel.id = "recentActivityPanel";
    panel.style.marginTop = "25px";
    panel.style.padding = "25px";

    const header = createElement("div", "panel-header");
    const headingArea = createElement("div");

    headingArea.append(
        createElement("h3", "", "Recent Activity"),
        createElement("p", "", "Latest activities on your campus platform")
    );

    const refreshButton = createElement("button", "action-button", "Refresh");
    refreshButton.type = "button";
    refreshButton.addEventListener("click", loadRecentActivity);

    header.append(headingArea, refreshButton);

    const activityList = createElement("div");
    activityList.id = "recentActivityList";
    activityList.style.marginTop = "20px";

    panel.append(header, activityList);

    const dashboardGrid = overview.querySelector(".dashboard-grid");

    if (dashboardGrid) {
        dashboardGrid.insertAdjacentElement("afterend", panel);
    } else {
        overview.appendChild(panel);
    }

    return panel;
}


function getActivityDetails(activity) {
    const type = String(activity.activity_type || "");

    if (type === "user_registered") {
        return { icon: "👤", label: "New User", color: "#2563eb" };
    }

    if (type === "lost_item_submitted") {
        return { icon: "🔍", label: "Lost Item Submitted", color: "#d97706" };
    }

    if (type === "found_item_submitted") {
        return { icon: "📦", label: "Found Item Submitted", color: "#2563eb" };
    }

    if (type === "lost_item_approved" || type === "found_item_approved") {
        return { icon: "✓", label: "Report Approved", color: "#16a34a" };
    }

    if (type === "lost_item_rejected" || type === "found_item_rejected") {
        return { icon: "✕", label: "Report Rejected", color: "#dc2626" };
    }

    if (type === "claim_submitted") {
        return { icon: "📩", label: "New Claim", color: "#7c3aed" };
    }

    return { icon: "•", label: "Activity", color: "#64748b" };
}


function renderRecentActivities(activities) {
    const container = document.getElementById("recentActivityList");
    if (!container) return;

    container.replaceChildren();

    if (!activities || activities.length === 0) {
        showMessage(container, "No recent activity found.");
        return;
    }

    activities.forEach(activity => {
        const details = getActivityDetails(activity);
        const row = createElement("div", "recent-activity-item");

        row.style.display = "flex";
        row.style.alignItems = "flex-start";
        row.style.gap = "15px";
        row.style.padding = "16px 0";
        row.style.borderBottom = "1px solid #e5e7eb";

        const icon = createElement("div", "recent-activity-icon", details.icon);
        icon.style.width = "42px";
        icon.style.height = "42px";
        icon.style.minWidth = "42px";
        icon.style.borderRadius = "50%";
        icon.style.display = "flex";
        icon.style.alignItems = "center";
        icon.style.justifyContent = "center";
        icon.style.backgroundColor = details.color + "18";
        icon.style.color = details.color;
        icon.style.fontSize = "19px";
        icon.style.fontWeight = "bold";

        const content = createElement("div");
        content.style.flex = "1";

        const title = createElement("h4", "", activity.title || "Platform activity");
        title.style.margin = "0 0 6px";
        title.style.fontSize = "15px";

        const description = createElement("p", "", activity.description || "");
        description.style.margin = "0 0 7px";
        description.style.color = "#64748b";
        description.style.fontSize = "13px";

        const meta = createElement(
            "small",
            "",
            details.label + " • " + formatDateTime(activity.activity_date)
        );

        meta.style.color = details.color;
        meta.style.fontSize = "12px";

        content.append(title, description, meta);
        row.append(icon, content);
        container.appendChild(row);
    });
}


async function loadRecentActivity() {
    const panel = createRecentActivitySection();
    if (!panel) return;

    const container = document.getElementById("recentActivityList");
    if (!container) return;

    showMessage(container, "Loading recent activity...");

    try {
        const result = await apiRequest("/api/admin/recent-activity");
        renderRecentActivities(getArray(result));
    } catch (error) {
        console.error("Recent activity error:", error);
        showMessage(container, "Unable to load recent activity: " + error.message);
    }
}


// =========================================
// PENDING APPROVALS
// =========================================

document.querySelectorAll("[data-approval-type]").forEach(button => {
    button.addEventListener("click", function() {
        document.querySelectorAll("[data-approval-type]")
            .forEach(item => item.classList.remove("active"));

        this.classList.add("active");
        currentApprovalType = this.dataset.approvalType;
        loadApprovals(currentApprovalType);
    });
});


async function loadApprovals(type) {
    const container = document.getElementById("approvalList");
    if (!container) return;

    showMessage(container, "Loading pending reports...");

    const endpoint = type === "lost"
        ? "/api/admin/pending-lost-items"
        : "/api/admin/pending-found-items";

    try {
        const result = await apiRequest(endpoint);
        const items = getArray(result);

        if (items.length === 0) {
            showMessage(container, "No pending " + type + " reports.");
            return;
        }

        const grid = createElement("div", "approval-grid");

        items.forEach(item => {
            const card = createElement("article", "approval-card");

            if (item.image) {
                const image = createElement("img");
                image.src = resolveImageUrl(item.image);
                image.alt = item.item_name || "Reported item";
                image.onerror = function() { this.remove(); };
                card.appendChild(image);
            }

            card.appendChild(
                createElement("h3", "", item.item_name || "Unnamed item")
            );

            const details = [
                "ID: " + item.id,
                "Category: " + (item.category || "Not available"),
                "Location: " + (item.location || "Not available"),
                "Date: " + formatDate(item.date),
                "Description: " + (item.description || "No description"),
                "Contact: " + (item.contact_email || "Not available")
            ];

            details.forEach(detail => {
                card.appendChild(createElement("p", "", detail));
            });

            const actions = createElement("div", "approval-actions");

            actions.appendChild(
                createActionButton("Approve", "approve-button", () => {
                    updateApproval(type, item.id, "approve");
                })
            );

            actions.appendChild(
                createActionButton("Reject", "reject-button", () => {
                    updateApproval(type, item.id, "reject");
                })
            );

            card.appendChild(actions);
            grid.appendChild(card);
        });

        container.replaceChildren(grid);

    } catch (error) {
        console.error("Approval loading error:", error);
        showMessage(container, "Unable to load approvals: " + error.message);
    }
}


// =========================================
// APPROVE / REJECT REPORT
// =========================================

async function updateApproval(type, id, action) {
    let reason = null;

    if (action === "reject") {
        reason = prompt("Enter the reason for rejection:");
        if (reason === null) return;
        reason = reason.trim();

        if (!reason) {
            alert("Please enter a rejection reason.");
            return;
        }
    }

    if (!confirm("Are you sure you want to " + action + " this report?")) {
        return;
    }

    const endpoint = "/api/admin/" + type + "-items/" + id + "/" + action;

    try {
        await apiRequest(endpoint, {
            method: "PATCH",
            body: JSON.stringify(action === "reject" ? { reason } : {})
        });

        alert("Report " + action + "d successfully!");

        await loadApprovals(type);
        await loadDashboardStats();
        await loadRecentActivity();

    } catch (error) {
        alert("Unable to update report: " + error.message);
    }
}


// =========================================
// MANAGE ALL REPORTS
// =========================================

document.querySelectorAll("[data-report-type]").forEach(button => {
    button.addEventListener("click", function() {
        document.querySelectorAll("[data-report-type]")
            .forEach(item => item.classList.remove("active"));

        this.classList.add("active");
        currentReportType = this.dataset.reportType;
        loadReports(currentReportType);
    });
});


async function loadReports(type) {
    const container = document.getElementById("reportList");
    if (!container) return;

    showMessage(container, "Loading reports...");

    try {
        const result = await apiRequest(
            type === "lost"
                ? "/api/admin/lost-items"
                : "/api/admin/found-items"
        );

        const items = getArray(result);

        if (items.length === 0) {
            showMessage(container, "No reports found.");
            return;
        }

        const wrapper = createElement("div", "admin-table-wrapper");
        const table = createElement("table", "admin-table");

        const headers = [
            "ID", "Item", "Category", "Location",
            "Status", "Approval", "Claim Points", "Action"
        ];

        const thead = createElement("thead");
        const headingRow = createElement("tr");

        headers.forEach(header => {
            headingRow.appendChild(createElement("th", "", header));
        });

        thead.appendChild(headingRow);
        const tbody = createElement("tbody");

        items.forEach(item => {
            const row = createElement("tr");

            [
                item.id,
                item.item_name,
                item.category,
                item.location,
                item.status
            ].forEach(value => {
                row.appendChild(createElement("td", "", value || "—"));
            });

            const approvalCell = createElement("td");
            approvalCell.appendChild(createStatusBadge(item.approval_status));
            row.appendChild(approvalCell);

            const pointsCell = createElement("td");
            const pointsInput = createElement("input", "claim-points-input");
            pointsInput.type = "number";
            pointsInput.min = "1";
            pointsInput.max = "100000";
            pointsInput.step = "1";
            pointsInput.placeholder = "Points";
            pointsInput.value = Number(item.claim_points || 0) || "";
            pointsInput.style.width = "90px";
            pointsInput.style.marginRight = "6px";

            const savePointsButton = createActionButton(
                "Save",
                "approve-button",
                async () => {
                    const points = Number(pointsInput.value);

                    if (!Number.isSafeInteger(points) || points <= 0 || points > 100000) {
                        alert("Enter a whole number of claim points between 1 and 100000.");
                        return;
                    }

                    savePointsButton.disabled = true;

                    try {
                        await apiRequest(
                            "/api/admin/items/" + type + "/" + item.id + "/claim-points",
                            {
                                method: "PATCH",
                                body: JSON.stringify({ claim_points: points })
                            }
                        );

                        alert("Claim points assigned successfully!");
                        await loadReports(type);
                    } catch (error) {
                        alert("Unable to assign claim points: " + error.message);
                        savePointsButton.disabled = false;
                    }
                }
            );

            pointsCell.append(pointsInput, savePointsButton);
            row.appendChild(pointsCell);

            const actionCell = createElement("td");

            actionCell.appendChild(
                createActionButton("Delete", "delete-button", async () => {
                    if (!confirm("Permanently delete this report?")) return;

                    try {
                        await apiRequest(
                            "/api/admin/" + type + "-items/" + item.id,
                            { method: "DELETE" }
                        );

                        alert("Report deleted successfully!");
                        await loadReports(type);
                        await loadDashboardStats();
                        await loadRecentActivity();
                    } catch (error) {
                        alert("Delete failed: " + error.message);
                    }
                })
            );

            row.appendChild(actionCell);
            tbody.appendChild(row);
        });

        table.append(thead, tbody);
        wrapper.appendChild(table);
        container.replaceChildren(wrapper);

    } catch (error) {
        console.error("Report loading error:", error);
        showMessage(container, "Unable to load reports: " + error.message);
    }
}


// =========================================
// USER MANAGEMENT
// =========================================

async function loadUsers() {
    const container = document.getElementById("userList");
    if (!container) return;

    showMessage(container, "Loading users...");

    try {
        const result = await apiRequest("/api/admin/users");
        allUsers = getArray(result);
        filterAndRenderUsers();

    } catch (error) {
        console.error("User loading error:", error);
        showMessage(container, "Unable to load users: " + error.message);
    }
}


function filterAndRenderUsers() {
    const searchInput = document.getElementById("userSearch");
    const search = (searchInput?.value || "").toLowerCase().trim();

    const filteredUsers = allUsers.filter(user => {
        const name = String(user.name || "").toLowerCase();
        const email = String(user.email || "").toLowerCase();
        const id = String(user.id || "").toLowerCase();

        return name.includes(search) ||
            email.includes(search) ||
            id.includes(search);
    });

    renderUsers(filteredUsers);
}


function renderUsers(users) {
    const container = document.getElementById("userList");
    if (!container) return;

    if (users.length === 0) {
        showMessage(container, "No users found.");
        return;
    }

    const wrapper = createElement("div", "admin-table-wrapper");
    const table = createElement("table", "admin-table");

    const headers = [
        "ID",
        "Name",
        "Email",
        "Role",
        "Points Balance",
        "Registered",
        "Give Points"
    ];

    const thead = createElement("thead");
    const headingRow = createElement("tr");

    headers.forEach(header => {
        headingRow.appendChild(createElement("th", "", header));
    });

    thead.appendChild(headingRow);

    const tbody = createElement("tbody");

    users.forEach(user => {
        const row = createElement("tr");

        [
            user.id,
            user.name,
            user.email,
            user.role
        ].forEach(value => {
            row.appendChild(createElement("td", "", value || "—"));
        });

        // Display the user's current points balance.
        const balanceCell = createElement("td");
        const balance = Number(user.points_balance || 0);
        balanceCell.textContent = balance.toLocaleString("en-US") + " points";
        row.appendChild(balanceCell);

        row.appendChild(
            createElement("td", "", formatDate(user.created_at))
        );

        // Only allow the administrator to credit non-admin accounts.
        const actionCell = createElement("td");

        if (String(user.role || "").toLowerCase() === "admin") {
            actionCell.textContent = "Administrator";
        } else {
            const pointsInput = createElement("input", "claim-points-input");
            pointsInput.type = "number";
            pointsInput.min = "1";
            pointsInput.max = "100000";
            pointsInput.step = "1";
            pointsInput.placeholder = "Points";
            pointsInput.setAttribute("aria-label", "Points to give to " + (user.name || "user"));
            pointsInput.style.width = "90px";
            pointsInput.style.marginRight = "6px";

            const givePointsButton = createActionButton(
                "Give Points",
                "approve-button",
                async () => {
                    const points = Number(pointsInput.value);

                    if (!Number.isSafeInteger(points) || points <= 0 || points > 100000) {
                        alert("Enter a whole number of points between 1 and 100000.");
                        pointsInput.focus();
                        return;
                    }

                    const confirmed = confirm(
                        "Give " + points + " points to " +
                        (user.name || user.email || ("User #" + user.id)) + "?"
                    );

                    if (!confirmed) return;

                    const reasonInput = prompt(
                        "Enter a reason for giving these points (optional):",
                        "Points awarded by administrator"
                    );

                    if (reasonInput === null) return;

                    givePointsButton.disabled = true;
                    givePointsButton.textContent = "Adding...";

                    try {
                        const result = await apiRequest(
                            "/api/admin/users/" + encodeURIComponent(user.id) + "/give-points",
                            {
                                method: "PATCH",
                                body: JSON.stringify({
                                    points,
                                    reason: reasonInput.trim()
                                })
                            }
                        );

                        const newBalance = Number(
                            result.new_balance ??
                            result.points_balance ??
                            (Number(user.points_balance || 0) + points)
                        );

                        user.points_balance = newBalance;

                        alert(
                            (result.message || "Points added successfully!") +
                            "\nPoints added: " + points +
                            "\nNew balance: " + newBalance
                        );

                        // Reload from the server so the displayed balance is authoritative.
                        await loadUsers();

                    } catch (error) {
                        alert("Unable to give points: " + error.message);
                        givePointsButton.disabled = false;
                        givePointsButton.textContent = "Give Points";
                    }
                }
            );

            actionCell.append(pointsInput, givePointsButton);
        }

        row.appendChild(actionCell);
        tbody.appendChild(row);
    });

    table.append(thead, tbody);
    wrapper.appendChild(table);
    container.replaceChildren(wrapper);
}


// =========================================
// USER SEARCH
// =========================================

document.getElementById("userSearch")
    ?.addEventListener("input", filterAndRenderUsers);


// =========================================
// CLAIMS MANAGEMENT
// =========================================

async function loadClaims() {
    const container = document.getElementById("claimList");
    if (!container) return;

    showMessage(container, "Loading claims...");

    try {
        const result = await apiRequest("/api/admin/claims");
        const claims = getArray(result);

        if (claims.length === 0) {
            showMessage(container, "No claims found.");
            return;
        }

        const wrapper = createElement("div", "admin-table-wrapper");
        const table = createElement("table", "admin-table");

        const headers = [
            "Claim ID",
            "Item Type",
            "Item ID",
            "Item",
            "Claimant",
            "Email",
            "Message",
            "Points Deducted",
            "Points Refunded",
            "Status",
            "Date",
            "Action"
        ];

        const thead = createElement("thead");
        const headingRow = createElement("tr");

        headers.forEach(header => {
            headingRow.appendChild(createElement("th", "", header));
        });

        thead.appendChild(headingRow);
        const tbody = createElement("tbody");

        claims.forEach(claim => {
            const row = createElement("tr");
            const itemType = claim.item_type || "found";
            const itemId = claim.item_id ?? claim.found_item_id ?? "—";
            const itemName = claim.item_name || claim.found_item_name || "—";

            [
                claim.id,
                itemType,
                itemId,
                itemName,
                claim.claimant_name || claim.name || claim.claimant_user_id || "—",
                claim.claimant_email || claim.email || "—",
                claim.message || "—",
                Number(claim.points_deducted || 0),
                Number(claim.points_refunded || 0)
            ].forEach(value => {
                row.appendChild(createElement("td", "", value));
            });

            const statusCell = createElement("td");
            statusCell.appendChild(createStatusBadge(claim.status));
            row.appendChild(statusCell);

            row.appendChild(
                createElement("td", "", formatDate(claim.created_at))
            );

            const actionCell = createElement("td");

            if (String(claim.status || "").toLowerCase() === "pending") {
                actionCell.appendChild(
                    createActionButton("Approve", "approve-button", async () => {
                        updateClaimStatus(claim.id, "approved");
                    })
                );

                actionCell.appendChild(
                    createActionButton("Reject", "reject-button", async () => {
                        updateClaimStatus(claim.id, "rejected");
                    })
                );
            } else {
                actionCell.appendChild(
                    createElement("span", "", "Reviewed")
                );
            }

            row.appendChild(actionCell);
            tbody.appendChild(row);
        });

        table.append(thead, tbody);
        wrapper.appendChild(table);
        container.replaceChildren(wrapper);

    } catch (error) {
        console.error("Claims loading error:", error);
        showMessage(container, "Unable to load claims: " + error.message);
    }
}


// =========================================
// ADMIN CLAIM REVIEW
// =========================================

async function updateClaimStatus(claimId, status) {
    const actionLabel = status === "approved" ? "approve" : "reject";
    let reason = null;

    if (status === "rejected") {
        reason = prompt("Enter a reason for rejecting this claim (optional):");
        if (reason === null) return;
    }

    const confirmation = status === "rejected"
        ? "Reject this claim? Any points deducted for this claim will be refunded to the claimant."
        : "Approve this claim?";

    if (!confirm(confirmation)) return;

    try {
        const result = await apiRequest(
            "/api/admin/claims/" + claimId + "/status",
            {
                method: "PATCH",
                body: JSON.stringify({ status, reason })
            }
        );

        if (status === "rejected") {
            alert(
                (result.message || "Claim rejected successfully!") +
                "\nPoints refunded: " + Number(result.refunded_points || 0)
            );
        } else {
            alert(result.message || "Claim approved successfully!");
        }

        await loadClaims();
        await loadRecentActivity();

    } catch (error) {
        alert("Unable to " + actionLabel + " claim: " + error.message);
    }
}


// =========================================
// INITIALIZE DASHBOARD
// =========================================

async function initializeDashboard() {
    await loadAdminProfile();

    await loadDashboardStats();
    await loadWeeklyChart();
    await loadRecentActivity();

    // Load initial pending approval content.
    loadApprovals("lost");
}

initializeDashboard();