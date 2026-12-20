// ==UserScript==
// @name          Planets.nu - Ship Transfer Tracker Plugin
// @namespace     planetsnu/shipTransferTracker
// @version       1.3
// @date          2026-12-20
// @author        sphere300
// @description   Adds a column to the ship to foreign ship transfer screen that shows what the target ship will hold after this turn's transfers
// @include       http://planets.nu/*
// @include       http://play.planets.nu/*
// @include       http://test.planets.nu/*
// @include       https://mobile.planets.nu/*
// @include       https://planets.nu/*

// ==/UserScript==

/*
How it works:
When one of your ships transfers to a ship you do not own, the transfer screen shows your ship's cargo on the left
and this ship's transfer on the right. The plugin adds a yellow column to the right of the transfer column with, for
each cargo row, the sum of:
  the cargo already on the target ship  only known when the target's owner shares full info with you (a full
                                        alliance in a game with "allies share full info"). Otherwise it is left out
                                        and the total is marked with a grey "+?".
  this turn's transfers to the target   this ship's transfer plus the transfers to the same target from all your
                                        other ships this turn. Only your own transfers are known.
The total row shows the same sum over the cargo (and, when the target's cargo is known, the target's cargo hold).
The column updates with every change made on the transfer screen.

When the ship is at one of your own planets, a second column to the left of the ship's cargo shows the planet's
cargo, with the planet icon above it. Once the ship has none of a resource left, transferring more of it loads it
from the planet onto the ship and straight into the transfer. Taking a transfer back returns what came from the
planet to the planet first. In deep space or at a foreign planet the column is not shown.

Change log:
1.0    Initial release [2026-11-28]
1.1    Planet column: transfer from your planet through the ship once the ship runs out [2026-12-11]
1.2    Columns and panel width allow for the panel's UI scale, so the columns no longer overlap and the panel
       is widened enough to fit them [2026-12-12]
1.3    The total column starts right of the ship images, so its header no longer covers the target ship, and the
       transfer buttons and panel move over to make room. The panel is widened only to the transfer buttons,
       with no empty space to their right [2026-12-20]
*/
function wrapper() { // wrapper for injection

	if (vgap.version < 3.0) {
		console.log("ShipTransferTracker plugin requires at least NU version 3.0. Plugin disabled.");
		return;
	}

	var plugin_version = 1.3;

	console.log("ShipTransferTracker plugin version: v" + plugin_version);

	var shipTransferTrackerPlugin =
	{
		/**
		 * processload: executed whenever a turn is loaded, hooks the transfer screen once
		 */
		processload: function () {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			plugin.drawn = {};
			plugin.hookTransferScreen();
		},

		loaddashboard: function () {
		},

		showdashboard: function () {
		},

		showsummary: function () {
		},

		loadmap: function () {
		},

		showmap: function () {
		},

		draw: function () {
		},

		loadplanet: function () {
		},

		loadstarbase: function () {
		},

		loadship: function () {
		},

		/***************************************************************************************
		 * Custom plugin variables
		 ***************************************************************************************/

		version: plugin_version,
		hooked: false,

		color: "#ffff00",
		unknownColor: "#999",
		planetColor: "#ffffff",

		// amounts drawn from the planet this session, by "shipId:targetId" then field, so taking a transfer back
		// returns them to the planet first
		drawn: {},

		// transfer screen methods that move one resource, and the field they move
		transferMethods: {
			transferNeut: "neutronium",
			transferDur: "duranium",
			transferTrit: "tritanium",
			transferMoly: "molybdenum",
			transferMoney: "megacredits",
			transferSupplies: "supplies",
			transferClans: "clans"
		},

		// transfer screen row id -> ship cargo field (the transfer field is "transfer" + field)
		rows: [
			{ id: "neu", field: "neutronium" },
			{ id: "dur", field: "duranium" },
			{ id: "tri", field: "tritanium" },
			{ id: "mol", field: "molybdenum" },
			{ id: "mc", field: "megacredits" },
			{ id: "supplies", field: "supplies" },
			{ id: "clans", field: "clans" },
			{ id: "fighters", field: "ammo" },
			{ id: "torpedo", field: "ammo" }
		],

		// fields that count towards the cargo hold, the same as the transfer screen's total row
		cargoFields: ["duranium", "tritanium", "molybdenum", "supplies", "clans", "ammo"],

		/***************************************************************************************
		 * Custom plugin methods
		 ***************************************************************************************/

		/**
		 * Wrap the transfer screen's renderScreen so the total column is added after every render.
		 * vgap.transferScreen is rebuilt on every load, so the prototype is wrapped (once).
		 */
		hookTransferScreen: function () {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			if (plugin.hooked || typeof vgapTransferScreen === "undefined")
				return;
			plugin.hooked = true;

			var originalRenderScreen = vgapTransferScreen.prototype.renderScreen;
			vgapTransferScreen.prototype.renderScreen = function () {
				var result = originalRenderScreen.apply(this, arguments);
				// a re-render removes the hovered cell before its mouseleave fires
				$("#ShipTransferTrackerPopup").hide();
				try {
					// the planet column first: it may move the form right, and the total column is placed after it
					plugin.addPlanetColumn(this);
				} catch (e) {
					console.log("ShipTransferTracker: failed to add the planet column", e);
				}
				try {
					plugin.addTotalColumn(this);
				} catch (e) {
					console.log("ShipTransferTracker: failed to add the total column", e);
				}
				return result;
			};

			// a transfer of a resource the ship has none of left comes from the planet instead
			Object.keys(plugin.transferMethods).forEach(function (name) {
				var field = plugin.transferMethods[name];
				var original = vgapTransferScreen.prototype[name];
				if (typeof original != "function")
					return;
				vgapTransferScreen.prototype[name] = function (change) {
					try {
						if (plugin.transferViaPlanet(this, field, change, original))
							return;
					} catch (e) {
						console.log("ShipTransferTracker: failed to transfer from the planet", e);
					}
					return original.apply(this, arguments);
				};
			});
		},

		/**
		 * The planet a ship to foreign ship transfer can draw from: one of the player's planets at the ship's location.
		 * Null in deep space, at a foreign planet, and for any other kind of transfer.
		 */
		sourcePlanet: function (screen) {
			if (screen.transferType != "shipToOther" || !screen.from || screen.from.transfertargettype != 2)
				return null;
			var planet = vgap.planetAt(screen.from.x, screen.from.y);
			if (!planet || planet.ownerid != vgap.player.id)
				return null;
			return planet;
		},

		/**
		 * Handle a transfer through the planet: returns true when it was handled, false to let the game handle it.
		 * Sending (change > 0) when the ship has none of the field left loads it from the planet onto the ship and
		 * straight into the transfer. Taking back (change < 0) returns what was drawn from the planet to the planet
		 * first, and the rest to the ship as usual.
		 */
		transferViaPlanet: function (screen, field, change, original) {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			if (!change)
				return false;
			var planet = plugin.sourcePlanet(screen);
			if (!planet)
				return false;

			var key = screen.from.id + ":" + screen.to.id;
			var drawn = plugin.drawn[key] || (plugin.drawn[key] = {});

			if (change > 0) {
				if (plugin.toNumber(screen.from[field]) > 0)
					return false;
				// only limited by the planet: the ship passes it straight on, so its hold does not limit the transfer
				var amount = Math.min(change, plugin.toNumber(planet[field]));
				if (!(amount > 0))
					return false;
				planet[field] = plugin.toNumber(planet[field]) - amount;
				screen.to[field] = plugin.toNumber(screen.to[field]) + amount;
				planet.changed = 1;
				drawn[field] = (drawn[field] || 0) + amount;
				screen.update();
				return true;
			}

			var back = Math.min(-change, drawn[field] || 0, plugin.toNumber(screen.to[field]));
			if (!(back > 0))
				return false;
			planet[field] = plugin.toNumber(planet[field]) + back;
			screen.to[field] = plugin.toNumber(screen.to[field]) - back;
			planet.changed = 1;
			drawn[field] -= back;
			var rest = -change - back;
			if (rest > 0 && plugin.toNumber(screen.to[field]) > 0)
				original.call(screen, -rest);
			else
				screen.update();
			return true;
		},

		/**
		 * Add a column to the left of the ship's cargo with the planet's cargo, and the planet icon above it,
		 * when a ship at one of the player's planets transfers to a foreign ship
		 */
		addPlanetColumn: function (screen) {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			var planet = plugin.sourcePlanet(screen);
			if (!planet)
				return;
			var form = $("#TransferScreen #tform");
			if (form.length == 0)
				return;

			var tip = "On planet " + planet.id + ": " + planet.name +
				". Once the ship has none left, transfers come from the planet.";
			var panel = vgap.more;
			var entries = [];
			for (var i = 0; i < plugin.rows.length; i++) {
				var r = plugin.rows[i];
				if (r.field == "ammo")
					continue;
				var row = form.children("#" + r.id + ".formrow");
				if (row.length == 0)
					continue;
				var rect = plugin.textRect(row.children(".firstval")[0] || row[0]);
				var cell = plugin.addCell(rect, String(plugin.toNumber(planet[r.field])), tip, panel.offset().left);
				cell.css({ color: plugin.planetColor, "pointer-events": "auto", cursor: "default" });
				(function (row) { cell.on("click", function () { row.click(); }); })(row);
				entries.push(cell);
			}
			if (entries.length == 0)
				return;

			// page px throughout, divided by the scale when set as CSS
			var scale = plugin.scale();
			var width = 0;
			for (var w = 0; w < entries.length; w++)
				width = Math.max(width, plugin.pageWidth(entries[w]));

			// move the form (and the ship images above it) right when the column does not fit left of the ship's cargo
			var title = panel.children(".MoreTitle").first();
			var images = title.find("img");
			var available = plugin.valueTextLeft(form) - panel.offset().left - 2 * plugin.gap * scale;
			var shift = Math.ceil((width - available) / scale);
			if (shift > 0) {
				plugin.shiftElement(form, shift);
				// the game's title has the target ship image first (absolute) and the player's ship image second (float)
				images.each(function () {
					var img = $(this);
					if (img.css("position") == "absolute")
						img.css("left", ((parseFloat(img.css("left")) || 0) + shift) + "px");
					else
						img.css("margin-left", ((parseFloat(img.css("margin-left")) || 0) + shift) + "px");
				});
			}

			// right align the column just left of the ship's cargo
			var columnRight = plugin.valueTextLeft(form) - plugin.gap * scale;
			var origin = panel.offset();
			for (var c = 0; c < entries.length; c++)
				entries[c].css("left", Math.round((columnRight - plugin.pageWidth(entries[c]) - origin.left) / scale + panel.scrollLeft()) + "px");

			// the planet icon in the title, centred over the column and in line with the ship images
			var lineImg = images.first();
			if (title.length > 0 && lineImg.length > 0) {
				if (title.css("position") == "static")
					title.css("position", "relative");
				var imgRect = lineImg[0].getBoundingClientRect();
				var size = imgRect.height ? imgRect.height / scale : 30;
				var titleOrigin = title.offset();
				$("<img class='ShipTransferTrackerPlanet'/>")
					.attr({ src: planet.img, title: planet.id + ": " + planet.name })
					.css({
						position: "absolute",
						width: size + "px",
						height: size + "px",
						top: Math.round((imgRect.top + window.pageYOffset - titleOrigin.top) / scale) + "px",
						left: Math.round((columnRight - width / 2 - titleOrigin.left) / scale - size / 2) + "px"
					})
					.appendTo(title);
			}

			plugin.fitPanel(entries);
		},

		/**
		 * Page x of the left edge of the leftmost ship cargo value text (.firstval) in the form
		 */
		valueTextLeft: function (form) {
			var left = Infinity;
			form.find(".formrow > .firstval").each(function () {
				var range = document.createRange();
				range.selectNodeContents(this);
				var rect = range.getBoundingClientRect();
				if (rect.width > 0)
					left = Math.min(left, rect.left + window.pageXOffset);
			});
			if (left == Infinity)
				left = form.offset().left;
			return left;
		},

		/**
		 * Move an element right by shift px, whatever its positioning
		 */
		shiftElement: function (el, shift) {
			var position = el.css("position");
			if (position == "relative") {
				el.css("left", ((parseFloat(el.css("left")) || 0) + shift) + "px");
			}
			else if (position == "absolute" || position == "fixed") {
				// the element may be anchored by "right", so pin it by "left" instead
				var left = el.position().left;
				el.css({ left: (left + shift) + "px", right: "auto" });
			}
			else {
				// relative positioning moves it without changing the layout around it
				el.css({ position: "relative", left: shift + "px" });
			}
		},

		/**
		 * Is the cargo on a foreign ship known (shared by an ally with full info)
		 */
		cargoKnown: function (ship) {
			return ship.ownerid == vgap.player.id || ship.fullinfo === true;
		},

		/**
		 * The sum of this turn's transfers to a foreign ship from all of the player's ships.
		 * The ship on the transfer screen uses the screen's live values.
		 */
		incomingTransfers: function (targetId, screen) {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			var sum = {};
			var fields = ["neutronium", "duranium", "tritanium", "molybdenum", "megacredits", "supplies", "clans", "ammo"];
			for (var f = 0; f < fields.length; f++)
				sum[fields[f]] = 0;

			// per ship transfers, for the hover breakdown
			sum.ships = [];

			for (var i = 0; i < vgap.myships.length; i++) {
				var ship = vgap.myships[i];
				var isScreenShip = ship.id == screen.from.id;
				if (!isScreenShip && !(ship.transfertargettype == 2 && ship.transfertargetid == targetId))
					continue;
				var values = {};
				for (var j = 0; j < fields.length; j++) {
					var value = plugin.toNumber(isScreenShip ? screen.to[fields[j]] : ship["transfer" + fields[j]]);
					values[fields[j]] = value;
					sum[fields[j]] += value;
				}
				sum.ships.push({ ship: ship, current: isScreenShip, values: values });
			}
			return sum;
		},

		/**
		 * The hover breakdown of a total: the target's cargo, then each of the player's ships transferring.
		 * fields is the list of cargo fields summed for this cell.
		 */
		breakdownHtml: function (title, fields, target, known, incoming) {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			var sumOf = function (obj) {
				var s = 0;
				for (var i = 0; i < fields.length; i++)
					s += plugin.toNumber(obj[fields[i]]);
				return s;
			};
			var line = function (label, value, style) {
				return "<tr" + (style ? " style='" + style + "'" : "") + "><td style='padding-right:12px;'>" + label +
					"</td><td style='text-align:right;'>" + value + "</td></tr>";
			};

			var esc = function (text) {
				return $("<div/>").text(text == null ? "" : String(text)).html();
			};

			var html = "<div style='font-weight:bold;margin-bottom:4px;'>" + esc(title) + "</div><table style='border-collapse:collapse;'>";
			var total = 0;

			if (known) {
				var onBoard = sumOf(target);
				total += onBoard;
				html += line("On " + target.id + ": " + esc(target.name), onBoard, "color:#ccc;");
			}
			else
				html += line("On " + target.id + ": " + esc(target.name), "?", "color:" + plugin.unknownColor + ";");

			var any = false;
			for (var s = 0; s < incoming.ships.length; s++) {
				var entry = incoming.ships[s];
				var amount = sumOf(entry.values);
				if (amount == 0 && !entry.current)
					continue;
				any = true;
				total += amount;
				html += line("+ " + entry.ship.id + ": " + esc(entry.ship.name) + (entry.current ? " (this ship)" : ""), amount);
			}
			if (!any)
				html += line("No transfers from your ships", "", "color:" + plugin.unknownColor + ";");

			html += line("Total", total + (known ? "" : " +?"), "border-top:1px solid #666;color:" + plugin.color + ";font-weight:bold;");
			html += "</table>";
			return html;
		},

		/**
		 * Show the hover popup next to a cell; the cell forwards clicks to its row so the row can still be selected
		 */
		attachPopup: function (cell, html, row) {
			cell.css({ "pointer-events": "auto", cursor: "default" }).removeAttr("title");
			cell.on("mouseenter", function () {
				var popup = $("#ShipTransferTrackerPopup");
				if (popup.length == 0)
					popup = $("<div id='ShipTransferTrackerPopup'></div>").css({
						position: "fixed",
						"z-index": 100000,
						background: "rgba(20,20,20,0.95)",
						border: "1px solid #666",
						"border-radius": "4px",
						padding: "6px 8px",
						color: "#fff",
						"font-size": "12px",
						"white-space": "nowrap",
						"pointer-events": "none"
					}).appendTo("body");
				if (!vgap.plugins["shipTransferTrackerPlugin"].popupWatch) {
					// closing the panel removes the cell without a mouseleave, so hide on any move off the cells
					vgap.plugins["shipTransferTrackerPlugin"].popupWatch = true;
					$(document).on("mousemove", function (e) {
						if (!$(e.target).closest(".ShipTransferTrackerTotal").length)
							$("#ShipTransferTrackerPopup").hide();
					});
				}
				popup.html(html).show();
				var rect = cell[0].getBoundingClientRect();
				var left = rect.right + 10;
				if (left + popup.outerWidth() > window.innerWidth)
					left = Math.max(0, rect.left - 10 - popup.outerWidth());
				var top = Math.min(rect.top, window.innerHeight - popup.outerHeight() - 4);
				popup.css({ left: left + "px", top: Math.max(0, top) + "px" });
			});
			cell.on("mouseleave", function () {
				$("#ShipTransferTrackerPopup").hide();
			});
			if (row)
				cell.on("click", function () { row.click(); });
		},

		/**
		 * Add the yellow total column to the right of the transfer column on a ship to foreign ship transfer
		 */
		addTotalColumn: function (screen) {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			// a re-render removes the hovered cell before its mouseleave fires
			$("#ShipTransferTrackerPopup").hide();
			if (screen.transferType != "shipToOther" || !screen.from || screen.from.transfertargettype != 2)
				return;

			var target = vgap.getShip(screen.to.id);
			if (!target)
				return;

			var known = plugin.cargoKnown(target);
			var incoming = plugin.incomingTransfers(target.id, screen);
			var form = $("#TransferScreen #tform");
			if (form.length == 0)
				return;

			var unknownMark = known ? "" : " <span style='font-size:10px;color:" + plugin.unknownColor + ";'>+?</span>";
			var tip = known ?
				"Cargo on " + target.name + " plus this turn's transfers from all your ships" :
				"This turn's transfers from all your ships (the cargo on " + target.name + " is not known)";

			// the column starts just right of the widest transfer value (its text, not its box), and right of the
			// ship images in the title so its header does not cover the target ship's image
			var columnLeft = plugin.valueTextRight(form) + plugin.gap * plugin.scale();
			vgap.more.children(".MoreTitle").first().find("img").not(".ShipTransferTrackerPlanet").each(function () {
				var r = this.getBoundingClientRect();
				if (r.width > 0)
					columnLeft = Math.max(columnLeft, r.right + window.pageXOffset + plugin.gap * plugin.scale());
			});

			var targetHull = vgap.getHull(target.hullid);
			// the most the target can hold, in grey after a total: "/1200"
			var maxMark = function (max) {
				return " <span style='font-size:11px;color:#999;'>/" + max + "</span>";
			};

			var cells = [];
			var firstRow = null;
			for (var i = 0; i < plugin.rows.length; i++) {
				var r = plugin.rows[i];
				var row = form.children("#" + r.id + ".formrow");
				if (row.length == 0)
					continue;
				var total = incoming[r.field] + (known ? plugin.toNumber(target[r.field]) : 0);
				var rowRect = plugin.textRect(row.children(".secondval")[0] || row[0]);
				// fuel goes in the fuel tank, so its row shows the tank's size
				var fuelMax = r.field == "neutronium" && targetHull ? maxMark(targetHull.fueltank) : "";
				var cell = plugin.addCell(rowRect, total + unknownMark + fuelMax, tip, columnLeft);
				var label = row.children("label").text().trim() || r.field;
				plugin.attachPopup(cell, plugin.breakdownHtml(label, [r.field], target, known, incoming), row);
				cells.push(cell);
				if (!firstRow)
					firstRow = rowRect;
			}

			// total row: the same sum over the cargo hold
			var cargoTotal = 0;
			for (var c = 0; c < plugin.cargoFields.length; c++) {
				var field = plugin.cargoFields[c];
				cargoTotal += incoming[field] + (known ? plugin.toNumber(target[field]) : 0);
			}
			var totalRow = form.children("#totalnolabel");
			if (totalRow.length > 0 && firstRow) {
				var hold = targetHull ? maxMark(targetHull.cargo) : "";
				var totalCell = plugin.addCell(plugin.textRect(totalRow[0]), cargoTotal + unknownMark + hold, tip, columnLeft);
				plugin.attachPopup(totalCell, plugin.breakdownHtml("Cargo", plugin.cargoFields, target, known, incoming));
				cells.push(totalCell);
			}

			// header in the title row beside the target ship, in line with the column
			if (firstRow) {
				var headerText = "Total";
				var title = vgap.more.children(".MoreTitle").first();
				var targetImg = title.find("img").first();
				var header;
				if (targetImg.length > 0) {
					var imgRect = targetImg[0].getBoundingClientRect();
					header = plugin.addCell({ top: imgRect.top + window.pageYOffset, height: imgRect.height }, headerText,
						tip, columnLeft, title);
				}
				else
					header = plugin.addCell({ top: firstRow.top - 14, height: 14 }, headerText, tip, columnLeft);
			}

			// the header sits above the buttons, so only the rows push the buttons right
			plugin.clearTransferControl(cells);
			if (header)
				cells.push(header);
			plugin.fitPanel(cells);
		},

		// space in px between the transfer values, the column and the transfer buttons
		gap: 10,

		/**
		 * Page x of the right edge of the widest transfer value text (.secondval) in the form
		 */
		valueTextRight: function (form) {
			var right = 0;
			form.find(".formrow > .secondval").each(function () {
				var range = document.createRange();
				range.selectNodeContents(this);
				var rect = range.getBoundingClientRect();
				if (rect.width > 0)
					right = Math.max(right, rect.right + window.pageXOffset);
			});
			if (right == 0)
				right = form.offset().left + form.outerWidth();
			return right;
		},

		/**
		 * Page position (top, height) of an element's text, or of the element when it has no text
		 */
		textRect: function (el) {
			var rect = null;
			if (el.textContent && el.textContent.trim() != "") {
				var range = document.createRange();
				range.selectNodeContents(el);
				rect = range.getBoundingClientRect();
			}
			if (!rect || rect.height == 0)
				rect = el.getBoundingClientRect();
			return { top: rect.top + window.pageYOffset, height: rect.height };
		},

		/**
		 * Place a yellow cell on the transfer panel at page x pageLeft, vertically centred on rect.
		 * Cells go on the panel (not in the game's rows) so the game's own layout is left untouched.
		 */
		addCell: function (rect, html, tip, pageLeft, container) {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			var panel = container || vgap.more;
			if (panel.css("position") == "static")
				panel.css("position", "relative");
			var origin = panel.offset();
			// page px to the panel's CSS px
			var scale = plugin.scale();

			var cell = $("<div class='ShipTransferTrackerTotal'></div>")
				.html(html)
				.attr("title", tip)
				.css({
					position: "absolute",
					left: Math.round((pageLeft - origin.left) / scale + panel.scrollLeft()) + "px",
					top: Math.round((rect.top - origin.top) / scale + panel.scrollTop()) + "px",
					height: Math.round(rect.height / scale) + "px",
					"line-height": Math.round(rect.height / scale) + "px",
					color: plugin.color,
					"white-space": "nowrap",
					"pointer-events": "none",
					"z-index": 1
				})
				.appendTo(panel);
			return cell;
		},

		/**
		 * Move the transfer buttons (#tcontrol) right when they overlap the column.
		 * The game builds a new #tcontrol on every render, so the shift does not add up.
		 */
		clearTransferControl: function (cells) {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			var control = $("#tcontrol");
			if (control.length == 0 || cells.length == 0 || !control.is(":visible"))
				return;
			var scale = plugin.scale();
			var columnRight = 0, columnTop = Infinity, columnBottom = 0;
			for (var i = 0; i < cells.length; i++) {
				var r = cells[i][0].getBoundingClientRect();
				columnRight = Math.max(columnRight, r.right);
				columnTop = Math.min(columnTop, r.top);
				columnBottom = Math.max(columnBottom, r.bottom);
			}
			// only when the buttons sit beside the rows (not above or below them, as in the mobile layout)
			var controlRect = control[0].getBoundingClientRect();
			if (controlRect.top >= columnBottom || controlRect.bottom <= columnTop)
				return;
			var shift = Math.ceil((columnRight - controlRect.left) / scale + plugin.gap);
			if (shift <= 0)
				return;
			plugin.shiftElement(control, shift);
		},

		/**
		 * Widen the transfer panel when the column or the transfer buttons do not fit in it
		 */
		fitPanel: function (cells) {
			var plugin = vgap.plugins["shipTransferTrackerPlugin"];
			if (!vgap.more || vgap.more.length == 0 || cells.length == 0)
				return;
			var panel = vgap.more;
			// page px; the panel's width is set in its own (unscaled) CSS px
			var scale = plugin.scale();

			// the width added on an earlier render, unless the game has since set the width itself
			var width = panel.width();
			var fit = panel.data("ShipTransferTrackerFit");
			var widened = fit && fit.width == width ? fit.widened : 0;
			var baseRight = panel[0].getBoundingClientRect().right - widened * scale;

			var right = 0;
			for (var i = 0; i < cells.length; i++)
				right = Math.max(right, cells[i][0].getBoundingClientRect().right + 2 * plugin.gap * scale);
			// the buttons themselves, not their box: the box can reach further right than the buttons
			var control = $("#tcontrol");
			if (control.length > 0 && control.is(":visible")) {
				var buttonsRight = 0;
				control.children(":visible").each(function () {
					var r = this.getBoundingClientRect();
					if (r.width > 0)
						buttonsRight = Math.max(buttonsRight, r.right);
				});
				if (buttonsRight == 0)
					buttonsRight = control[0].getBoundingClientRect().right;
				right = Math.max(right, buttonsRight + plugin.gap * scale);
			}

			// recomputed from the game's own width on every render, so the panel never keeps more than it needs
			var add = Math.max(0, Math.ceil((right - baseRight) / scale));
			if (add != widened)
				panel.width(width - widened + add);
			panel.data("ShipTransferTrackerFit", { width: panel.width(), widened: add });
		},

		/**
		 * The panel's on-screen scale (it is drawn with a CSS transform): page px per CSS px.
		 * Page positions and sizes are divided by it before they are set as CSS.
		 */
		scale: function () {
			var panel = vgap.more;
			if (panel && panel.length > 0 && panel.outerWidth() > 0) {
				var s = panel[0].getBoundingClientRect().width / panel.outerWidth();
				if (s > 0)
					return s;
			}
			var v = Number(vgap.scale);
			return v > 0 ? v : 1;
		},

		/**
		 * Width of an element on the page (after the panel's scale)
		 */
		pageWidth: function (el) {
			return el[0].getBoundingClientRect().width;
		},

		toNumber: function (value) {
			var n = Number(value);
			return isNaN(n) ? 0 : n;
		}

	}; //end shipTransferTrackerPlugin

	// register your plugin with NU
	vgap.registerPlugin(shipTransferTrackerPlugin, "shipTransferTrackerPlugin");

} //wrapper for injection

var script = document.createElement("script");
script.type = "application/javascript";
script.textContent = "(" + wrapper + ")();";

document.body.appendChild(script);
document.body.removeChild(script);
